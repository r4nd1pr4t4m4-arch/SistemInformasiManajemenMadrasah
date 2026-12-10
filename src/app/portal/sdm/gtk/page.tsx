'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Lock, LogIn, Plus, RefreshCw, ShieldAlert } from 'lucide-react';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { isMadrasahInstitution, validateGtkIdentityInput } from '@/lib/domain/gtk-identity';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  AkademikErrorBanner,
  AkademikToast,
  useAkademikToast,
} from '@/components/portal/akademik/akademik-ui';
import { GtkListSection } from '@/components/portal/sdm/gtk/gtk-list-section';
import {
  GtkDeleteModal,
  GtkFormModal,
} from '@/components/portal/sdm/gtk/gtk-form-and-delete-modals';
import {
  EMPTY_FORM,
  PAGE_SIZE,
  type ActiveAccount,
  type GtkFormState,
  type GtkItem,
} from '@/components/portal/sdm/gtk/types';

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

export default function ManajemenGtkPage() {
  const { hasPermission } = usePortalSession();
  const school = useInstitutionSettings();
  const isMadrasah = isMadrasahInstitution(school.institution_type);
  const sessionCanManage = hasPermission(PERMISSIONS.SDM_MANAGE);
  const [serverCanManage, setServerCanManage] = useState<boolean | null>(null);
  const canManage = serverCanManage ?? sessionCanManage;

  const { toast, showToast, dismissToast } = useAkademikToast();

  const [items, setItems] = useState<GtkItem[]>([]);
  const [accounts, setAccounts] = useState<ActiveAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<null | 'unauthenticated' | 'forbidden'>(null);

  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GtkItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<string>('ALL');
  const [filterActive, setFilterActive] = useState<string>('ALL');
  const [page, setPage] = useState(1);

  const [modalError, setModalError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<GtkFormState>(EMPTY_FORM);

  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);
  const savingRef = useRef(false);
  const togglingRef = useRef(false);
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
      const res = await fetch('/api/sdm?scope=gtk', {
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
          typeof data.error === 'string' ? data.error : 'Gagal memuat data GTK.'
        );
      }

      hasLoadedOnceRef.current = true;
      setAuthStatus(null);
      setItems(Array.isArray(data.items) ? (data.items as GtkItem[]) : []);
      setAccounts(
        Array.isArray(data.activeAccounts) ? (data.activeAccounts as ActiveAccount[]) : []
      );
      if (typeof data.canManage === 'boolean') {
        setServerCanManage(data.canManage);
      }
    } catch (e) {
      if (controller.signal.aborted || reqId !== requestIdRef.current) return;
      const msg = e instanceof Error ? e.message : 'Gagal memuat data GTK.';
      setLoadError(msg);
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
      if (filterType !== 'ALL' && item.staff_type !== filterType) return false;
      if (filterActive === 'AKTIF' && !item.is_active) return false;
      if (filterActive === 'NONAKTIF' && item.is_active) return false;
      if (!q) return true;
      return (
        item.full_name.toLowerCase().includes(q) ||
        (item.nip || '').toLowerCase().includes(q) ||
        (isMadrasah && (item.npk || '').toLowerCase().includes(q)) ||
        (isMadrasah && (item.peg_id || '').toLowerCase().includes(q)) ||
        (item.nuptk || '').toLowerCase().includes(q) ||
        (item.email || '').toLowerCase().includes(q)
      );
    });
  }, [items, search, filterType, filterActive, isMadrasah]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pagedItems = useMemo(
    () => filtered.slice(pageStart, pageStart + PAGE_SIZE),
    [filtered, pageStart]
  );

  const stats = useMemo(() => {
    const total = items.length;
    const guru = items.filter((i) => i.staff_type === 'GURU').length;
    const tu = items.filter((i) => i.staff_type === 'TATA_USAHA').length;
    const active = items.filter((i) => i.is_active).length;
    return { total, guru, tu, active };
  }, [items]);

  const hasCustomFilter =
    Boolean(search.trim()) || filterType !== 'ALL' || filterActive !== 'ALL';

  function resetFilters() {
    setSearch('');
    setFilterType('ALL');
    setFilterActive('ALL');
    setPage(1);
  }

  function openCreate() {
    if (!canManage) {
      showToast('error', 'Anda hanya memiliki akses lihat untuk data GTK.');
      return;
    }
    setEditingId(null);
    setModalError(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }

  function openEdit(item: GtkItem) {
    if (!canManage) {
      showToast('error', 'Anda hanya memiliki akses lihat untuk data GTK.');
      return;
    }
    setEditingId(item.id);
    setModalError(null);
    setForm({
      full_name: item.full_name || '',
      staff_type: item.staff_type || 'GURU',
      nip: item.nip || '',
      npk: item.npk || '',
      peg_id: item.peg_id || '',
      nuptk: item.nuptk || '',
      nik: item.nik || '',
      gender: item.gender || 'L',
      birth_place: item.birth_place || '',
      birth_date: item.birth_date || '',
      phone: item.phone || '',
      email: item.email || '',
      address: item.address || '',
      education_level: item.education_level || '',
      major: item.major || '',
      last_campus: item.last_campus || '',
      graduation_year: item.graduation_year ? String(item.graduation_year) : '',
      thesis_title: item.thesis_title || '',
      thesis_abstract: item.thesis_abstract || '',
      thesis_keywords: Array.isArray(item.thesis_keywords) ? item.thesis_keywords.join(', ') : '',
      thesis_article_url: item.thesis_article_url || '',
      employment_status: item.employment_status || 'GTY',
      join_date: item.join_date || '',
      profile_id: item.profile_id || '',
      is_active: item.is_active,
      show_in_public_directory: item.show_in_public_directory,
    });
    setModalOpen(true);
  }

  function requestDelete(item: GtkItem) {
    if (!canManage) {
      showToast('error', 'Anda hanya memiliki akses lihat untuk data GTK.');
      return;
    }
    setDeleteError(null);
    setDeleteTarget(item);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canManage) {
      setModalError('Akses ditolak. Peran Anda tidak memiliki izin mengelola data GTK.');
      return;
    }
    if (savingRef.current) return;

    const trimmedName = form.full_name.trim();
    if (trimmedName.length < 2) {
      setModalError('Nama lengkap minimal 2 karakter.');
      return;
    }

    const trimmedPegId = form.peg_id.trim();
    const trimmedNpk = form.npk.trim();
    const trimmedNuptk = form.nuptk.trim();

    const identityErr = validateGtkIdentityInput({
      peg_id: trimmedPegId,
      npk: trimmedNpk,
      nuptk: trimmedNuptk,
      isMadrasah,
    });
    if (identityErr) {
      setModalError(identityErr);
      return;
    }

    const gradYearTrimmed = form.graduation_year.trim();
    let parsedGradYear: number | null = null;
    if (gradYearTrimmed) {
      const yr = Number(gradYearTrimmed);
      if (!Number.isInteger(yr) || yr < 1950 || yr > 2100) {
        setModalError('Tahun lulus harus berupa tahun valid antara 1950 hingga 2100.');
        return;
      }
      parsedGradYear = yr;
    }

    const trimmedArticleUrl = form.thesis_article_url.trim();
    if (trimmedArticleUrl && !/^https?:\/\//i.test(trimmedArticleUrl)) {
      setModalError('URL artikel ilmiah harus diawali dengan http:// atau https://.');
      return;
    }

    const parsedKeywords = form.thesis_keywords
      .split(',')
      .map((kw) => kw.trim().replace(/^#+/, '').trim())
      .filter(Boolean);

    savingRef.current = true;
    setSaving(true);
    setModalError(null);

    try {
      const payload: Record<string, unknown> = {
        ...form,
        scope: 'gtk',
        ...(editingId ? { id: editingId } : {}),
        full_name: trimmedName,
        nip: form.nip.trim(),
        nuptk: trimmedNuptk,
        nik: form.nik.trim(),
        birth_place: form.birth_place.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        address: form.address.trim(),
        education_level: form.education_level.trim(),
        major: form.major.trim(),
        last_campus: form.last_campus.trim(),
        graduation_year: parsedGradYear,
        thesis_title: form.thesis_title.trim(),
        thesis_abstract: form.thesis_abstract.trim(),
        thesis_keywords: parsedKeywords,
        thesis_article_url: trimmedArticleUrl,
      };
      if (isMadrasah) {
        payload.npk = trimmedNpk;
        payload.peg_id = trimmedPegId;
      } else {
        delete payload.npk;
        delete payload.peg_id;
      }

      const res = await fetch('/api/sdm', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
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
            : 'Akses ditolak. Peran Anda tidak memiliki izin mengelola data GTK.'
        );
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal menyimpan data GTK.'
        );
      }

      setModalOpen(false);
      showToast(
        'success',
        editingId ? 'Data GTK berhasil diperbarui.' : 'Data GTK baru berhasil ditambahkan.'
      );
      await loadData(true);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Gagal menyimpan data GTK.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function toggleStatus(item: GtkItem) {
    if (!canManage) {
      showToast('error', 'Anda hanya memiliki akses lihat untuk data GTK.');
      return;
    }
    if (togglingRef.current) return;

    togglingRef.current = true;
    setTogglingId(item.id);

    try {
      const res = await fetch('/api/sdm', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'gtk',
          id: item.id,
          is_active: !item.is_active,
        }),
      });
      const data = await parseJsonSafe(res);

      if (res.status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        return;
      }
      if (res.status === 403) {
        setServerCanManage(false);
        showToast(
          'error',
          typeof data.error === 'string'
            ? data.error
            : 'Akses ditolak. Peran Anda tidak memiliki izin mengubah status GTK.'
        );
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal mengubah status GTK.'
        );
      }

      showToast('success', `Status ${item.full_name} berhasil diperbarui.`);
      await loadData(true);
    } catch (e) {
      showToast('error', e instanceof Error ? e.message : 'Gagal mengubah status GTK.');
    } finally {
      togglingRef.current = false;
      setTogglingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    if (!canManage) {
      setDeleteError('Akses ditolak. Peran Anda tidak memiliki izin menghapus data GTK.');
      return;
    }
    if (deletingRef.current) return;

    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);

    const target = deleteTarget;
    try {
      const res = await fetch(
        `/api/sdm?scope=gtk&id=${encodeURIComponent(target.id)}`,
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
            : 'Akses ditolak. Peran Anda tidak memiliki izin menghapus data GTK.'
        );
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal menghapus data GTK.'
        );
      }

      setDeleteTarget(null);
      showToast('success', `Data ${target.full_name} berhasil dihapus.`);
      await loadData(true);
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Gagal menghapus data GTK.');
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
            Sesi login Anda telah habis. Silakan masuk kembali untuk mengakses data GTK.
          </p>
        </div>
        <Link
          href="/login?next=/portal/sdm/gtk"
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
            Peran akun Anda tidak memiliki izin untuk melihat halaman Manajemen GTK.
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
              Manajemen GTK
            </h1>
            {!canManage && !loading && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                <Lock className="w-3 h-3" />
                Mode Lihat Saja
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-relaxed">
            Kelola data Guru dan Tenaga Kependidikan, status kepegawaian, dan penautan akun
            portal.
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
              Tambah GTK
            </button>
          )}
        </div>
      </div>

      <AkademikToast toast={toast} onDismiss={dismissToast} />

      <AkademikErrorBanner error={loadError} onRetry={() => void loadData(true)} />

      <GtkListSection
        stats={stats}
        loading={loading}
        refreshing={refreshing}
        totalItemsCount={items.length}
        filteredCount={filtered.length}
        pagedItems={pagedItems}
        pageStart={pageStart}
        currentPage={currentPage}
        totalPages={totalPages}
        search={search}
        filterType={filterType}
        filterActive={filterActive}
        hasCustomFilter={hasCustomFilter}
        canManage={canManage}
        togglingId={togglingId}
        onSearchChange={(value) => {
          setSearch(value);
          setPage(1);
        }}
        onFilterTypeChange={(value) => {
          setFilterType(value);
          setPage(1);
        }}
        onFilterActiveChange={(value) => {
          setFilterActive(value);
          setPage(1);
        }}
        onResetFilters={resetFilters}
        onPageChange={setPage}
        onToggleStatus={(item) => void toggleStatus(item)}
        onOpenEdit={openEdit}
        onRequestDelete={requestDelete}
      />

      {canManage && (
        <>
          <GtkFormModal
            open={modalOpen}
            editingId={editingId}
            form={form}
            accounts={accounts}
            saving={saving}
            modalError={modalError}
            onClose={() => {
              if (!saving) setModalOpen(false);
            }}
            onFormChange={setForm}
            onSubmit={handleSubmit}
          />

          <GtkDeleteModal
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
