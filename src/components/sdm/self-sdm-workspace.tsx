'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  LogIn,
  RefreshCw,
  User,
  X,
} from 'lucide-react';
import { PermissionDeniedState } from '@/components/ui/state-views';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { isMadrasahInstitution } from '@/lib/domain/gtk-identity';
import { NIK_MAX } from '@/lib/validation/identity';
import { GtkBiodataSection } from './self-sdm/gtk-biodata-section';
import { GuardianBiodataSection } from './self-sdm/guardian-biodata-section';
import { SelfSdmDocumentsSection } from './self-sdm/documents-section';
import {
  EntitySelectorBar,
  type SelectableEntityOption,
} from './biodata-reviews/entity-selector-bar';
import { ReviewSummaryBanner } from './biodata-reviews/review-summary-banner';
import {
  UnsentReviewLeaveModal,
  useUnsentReviewSession,
} from './biodata-reviews/unsent-review-guard';
import type { BiodataReviewItem } from './biodata-reviews/types';
import {
  INITIAL_GTK_FORM,
  mapGuardiansToForms,
  mapTeacherToGtkForm,
  type GtkFormState,
  type GtkSelfPayload,
  type GuardianFormState,
  type GuardianSelfPayload,
  type SelfSdmRoleScope,
  type SelfSdmSection,
  type ToastState,
} from './self-sdm/types';

export type { SelfSdmRoleScope, SelfSdmSection };

const REQUEST_TIMEOUT_MS = 20_000;

export function SelfSdmWorkspace({
  roleScope,
  section,
}: {
  roleScope: SelfSdmRoleScope;
  section: SelfSdmSection;
}) {
  const pathname = usePathname() || `/portal/${roleScope}/biodata-dokumen/${section}`;
  const { user: sessionUser, loading: sessionLoading } = usePortalSession();
  const school = useInstitutionSettings();
  const isMadrasah = isMadrasahInstitution(school.institution_type);
  const requiredRoles =
    roleScope === 'gtk' ? PERMISSIONS.GTK_BIODATA_VIEW : PERMISSIONS.ORTU_BIODATA_VIEW;
  const isClientAuthorized = useMemo(
    () => Boolean(sessionUser && sessionUser.roles.some((r) => requiredRoles.includes(r))),
    [sessionUser, requiredRoles]
  );
  const isUnauthenticated = !sessionLoading && !sessionUser;
  const isUnauthorized = !sessionLoading && Boolean(sessionUser) && !isClientAuthorized;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorStatus, setLoadErrorStatus] = useState<number | null>(null);
  const [gtkData, setGtkData] = useState<GtkSelfPayload | null>(null);
  const [guardians, setGuardians] = useState<GuardianSelfPayload[]>([]);
  const [savingGtk, setSavingGtk] = useState(false);
  const [savingGuardianId, setSavingGuardianId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadAbortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const savingGtkRef = useRef(false);
  const savingGuardianRef = useRef(false);

  const [gtkForm, setGtkForm] = useState<GtkFormState>(INITIAL_GTK_FORM);
  const [guardianForms, setGuardianForms] = useState<Record<string, GuardianFormState>>({});
  const [canReview, setCanReview] = useState(false);
  const [isInspectingOther, setIsInspectingOther] = useState(false);
  const [gtkReviews, setGtkReviews] = useState<BiodataReviewItem[]>([]);
  const [guardianReviewsById, setGuardianReviewsById] = useState<
    Record<string, BiodataReviewItem[]>
  >({});
  const [teachersList, setTeachersList] = useState<
    Array<{
      id: string;
      full_name: string;
      nip?: string | null;
      npk?: string | null;
      peg_id?: string | null;
      nuptk?: string | null;
      staff_type?: string | null;
    }>
  >([]);
  const [guardiansList, setGuardiansList] = useState<
    Array<{
      id: string;
      full_name: string;
      relationship?: string | null;
      student?: { full_name?: string; nis?: string | null } | Array<{ full_name?: string; nis?: string | null }> | null;
    }>
  >([]);
  const [selectedEntityId, setSelectedEntityId] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    const params = new URLSearchParams(window.location.search);
    return roleScope === 'gtk'
      ? params.get('teacherId') || ''
      : params.get('guardianId') || '';
  });

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      loadAbortRef.current?.abort();
    };
  }, []);

  const fetchSelfPayload = useCallback(
    async (
      targetId: string,
      controller: AbortController,
      seq: number
    ) => {
      let timedOut = false;
      const timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, REQUEST_TIMEOUT_MS);

      if (hasLoadedOnceRef.current) {
        setRefreshing(true);
      }

      try {
        const qs = new URLSearchParams({ scope: roleScope });
        if (targetId) {
          qs.set(roleScope === 'gtk' ? 'teacherId' : 'guardianId', targetId);
        }
        const res = await fetch(`/api/sdm/self?${qs.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (controller.signal.aborted || seq !== loadSeqRef.current) return;
        if (!res.ok) {
          if (res.status === 401) {
            clearPortalSessionCache();
            setGtkData(null);
            setGuardians([]);
          } else if (res.status === 403) {
            setGtkData(null);
            setGuardians([]);
          }
          const msg =
            res.status === 401
              ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
              : data.error || 'Gagal memuat data pribadi.';
          setLoadErrorStatus(res.status);
          setLoadError(msg);
          showToast('err', msg);
          return;
        }

        hasLoadedOnceRef.current = true;
        setLoadError(null);
        setLoadErrorStatus(null);
        setCanReview(Boolean(data.canReview));
        setIsInspectingOther(Boolean(data.isInspectingOther));
        setGtkReviews(Array.isArray(data.gtkReviews) ? data.gtkReviews : []);
        setGuardianReviewsById(data.guardianReviewsById || {});
        if (Array.isArray(data.teachersList)) setTeachersList(data.teachersList);
        if (Array.isArray(data.guardiansList)) setGuardiansList(data.guardiansList);

        const gtk: GtkSelfPayload | null = data.gtk || null;
        setGtkData(gtk);
        if (gtk?.teacher) {
          setGtkForm(mapTeacherToGtkForm(gtk.teacher));
        }

        const gList: GuardianSelfPayload[] = data.guardians || [];
        setGuardians(gList);
        setGuardianForms(mapGuardiansToForms(gList));
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          if (timedOut && seq === loadSeqRef.current) {
            const msg = 'Permintaan memuat data melebihi batas waktu. Silakan coba lagi.';
            setLoadErrorStatus(null);
            setLoadError(msg);
            showToast('err', msg);
          }
          return;
        }
        if (controller.signal.aborted || seq !== loadSeqRef.current) return;
        const msg = 'Tidak dapat terhubung ke server untuk memuat data.';
        setLoadErrorStatus(null);
        setLoadError(msg);
        showToast('err', msg);
      } finally {
        clearTimeout(timeoutId);
        if (seq === loadSeqRef.current && (!controller.signal.aborted || timedOut)) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [roleScope, showToast]
  );

  const loadSelfData = useCallback(
    async (overrideEntityId?: string) => {
      const targetId = overrideEntityId !== undefined ? overrideEntityId : selectedEntityId;
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;
      const seq = ++loadSeqRef.current;
      await fetchSelfPayload(targetId, controller, seq);
    },
    [fetchSelfPayload, selectedEntityId]
  );

  const basePath =
    roleScope === 'gtk'
      ? '/portal/gtk/biodata-dokumen'
      : '/portal/orang-tua/biodata-dokumen';

  const activeReviewEntity = useMemo(() => {
    if (roleScope === 'gtk') {
      return {
        type: 'GTK' as const,
        id: gtkData?.teacher?.id ? String(gtkData.teacher.id) : null,
        label: gtkData?.teacher?.full_name ? String(gtkData.teacher.full_name) : null,
        reviews: gtkReviews,
      };
    }
    const primaryGuardian = guardians[0] || null;
    return {
      type: 'ORANG_TUA' as const,
      id: primaryGuardian?.id || null,
      label: primaryGuardian?.full_name || null,
      reviews: primaryGuardian ? guardianReviewsById[primaryGuardian.id] || [] : [],
    };
  }, [gtkData, gtkReviews, guardianReviewsById, guardians, roleScope]);

  const unsentSession = useUnsentReviewSession({
    entityType: activeReviewEntity.type,
    entityId: activeReviewEntity.id,
    entityLabel: activeReviewEntity.label,
    canReview,
    allowedBasePath: basePath,
    reviews: activeReviewEntity.reviews,
    onAfterCancel: () => loadSelfData(),
    onNotifyToast: showToast,
  });

  const handleSelectTargetEntity = useCallback(
    (nextId: string) => {
      if (nextId === selectedEntityId) return;
      unsentSession.guardAction(() => {
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href);
          const paramKey = roleScope === 'gtk' ? 'teacherId' : 'guardianId';
          if (nextId) url.searchParams.set(paramKey, nextId);
          else url.searchParams.delete(paramKey);
          window.history.replaceState({}, '', url.toString());
        }
        setSelectedEntityId(nextId);
      });
    },
    [roleScope, selectedEntityId, unsentSession]
  );

  const selectorOptions = useMemo<SelectableEntityOption[]>(() => {
    if (roleScope === 'gtk') {
      return teachersList.map((t) => ({
        id: t.id,
        label: t.full_name,
        sublabel: [
          t.staff_type,
          t.nip ? `NIP: ${t.nip}` : '',
          isMadrasah && t.peg_id ? `PegID: ${t.peg_id}` : '',
          isMadrasah && t.npk ? `NPK: ${t.npk}` : '',
          t.nuptk ? `NUPTK: ${t.nuptk}` : '',
        ]
          .filter(Boolean)
          .join(' • '),
      }));
    }
    return guardiansList.map((g) => {
      const stu = Array.isArray(g.student) ? g.student[0] : g.student;
      return {
        id: g.id,
        label: g.full_name,
        sublabel: [
          g.relationship || 'WALI',
          stu?.full_name ? `Siswa: ${stu.full_name}` : '',
        ]
          .filter(Boolean)
          .join(' • '),
      };
    });
  }, [guardiansList, isMadrasah, roleScope, teachersList]);

  useEffect(() => {
    if (sessionLoading || !sessionUser || !isClientAuthorized) return;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;
    void fetchSelfPayload(selectedEntityId, controller, seq);
    return () => {
      controller.abort();
    };
  }, [fetchSelfPayload, isClientAuthorized, selectedEntityId, sessionLoading, sessionUser]);

  async function handleSaveGtk(e: FormEvent) {
    e.preventDefault();
    if (savingGtkRef.current || isInspectingOther) return;
    if (gtkForm.nik && gtkForm.nik.length !== NIK_MAX) {
      showToast('err', `NIK harus terdiri dari tepat ${NIK_MAX} digit angka (atau kosongkan).`);
      return;
    }
    const gradYearTrimmed = gtkForm.graduation_year.trim();
    if (gradYearTrimmed) {
      const yr = Number(gradYearTrimmed);
      if (!Number.isInteger(yr) || yr < 1950 || yr > 2100) {
        showToast('err', 'Tahun lulus harus berupa angka antara 1950 hingga 2100.');
        return;
      }
    }
    const articleUrlTrimmed = gtkForm.thesis_article_url.trim();
    if (articleUrlTrimmed && !/^https?:\/\//i.test(articleUrlTrimmed)) {
      showToast('err', 'URL artikel ilmiah harus diawali http:// atau https://');
      return;
    }
    savingGtkRef.current = true;
    setSavingGtk(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch('/api/sdm/self', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          scope: 'gtk',
          ...gtkForm,
          gender: gtkForm.gender === 'P' ? 'P' : 'L',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearPortalSessionCache();
        setGtkData(null);
        setGuardians([]);
        setLoadErrorStatus(401);
        setLoadError('Sesi login Anda telah berakhir. Silakan masuk kembali.');
      }
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan biodata GTK.');
      showToast('ok', 'Biodata GTK Anda berhasil diperbarui.');
      await loadSelfData();
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        showToast('err', 'Permintaan menyimpan biodata melebihi batas waktu. Silakan coba lagi.');
      } else {
        showToast('err', (err as Error).message);
      }
    } finally {
      clearTimeout(timeoutId);
      savingGtkRef.current = false;
      setSavingGtk(false);
    }
  }

  async function handleSaveGuardian(e: FormEvent, guardianId: string) {
    e.preventDefault();
    if (savingGuardianRef.current || savingGuardianId || isInspectingOther) return;
    const form = guardianForms[guardianId];
    if (!form) return;
    if (form.nik && form.nik.length !== NIK_MAX) {
      showToast('err', `NIK harus terdiri dari tepat ${NIK_MAX} digit angka (atau kosongkan).`);
      return;
    }
    savingGuardianRef.current = true;
    setSavingGuardianId(guardianId);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch('/api/sdm/self', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          scope: 'orang-tua',
          id: guardianId,
          ...form,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearPortalSessionCache();
        setGtkData(null);
        setGuardians([]);
        setLoadErrorStatus(401);
        setLoadError('Sesi login Anda telah berakhir. Silakan masuk kembali.');
      }
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan biodata orang tua/wali.');
      showToast('ok', 'Biodata orang tua/wali Anda berhasil diperbarui.');
      await loadSelfData();
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        showToast('err', 'Permintaan menyimpan biodata melebihi batas waktu. Silakan coba lagi.');
      } else {
        showToast('err', (err as Error).message);
      }
    } finally {
      clearTimeout(timeoutId);
      savingGuardianRef.current = false;
      setSavingGuardianId(null);
    }
  }

  const querySuffix = selectedEntityId
    ? `?${roleScope === 'gtk' ? 'teacherId' : 'guardianId'}=${encodeURIComponent(selectedEntityId)}`
    : '';
  const biodataHref = `${basePath}/biodata${querySuffix}`;
  const dokumenHref = `${basePath}/dokumen${querySuffix}`;

  const loginHref = `/login?next=${encodeURIComponent(pathname)}`;

  const effectiveLoading = sessionLoading || (isClientAuthorized && loading);
  const effectiveLoadErrorStatus = isUnauthenticated
    ? 401
    : isUnauthorized
      ? 403
      : loadErrorStatus;
  const effectiveLoadError = isUnauthenticated
    ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
    : isUnauthorized
      ? 'Anda tidak memiliki izin untuk mengakses halaman biodata & dokumen ini.'
      : loadError;

  if (effectiveLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="max-w-6xl mx-auto glass-card rounded-3xl p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2"
      >
        <Loader2 className="w-4 h-4 animate-spin" /> Memuat data biodata &amp; dokumen...
      </div>
    );
  }

  if (effectiveLoadError && effectiveLoadErrorStatus === 403) {
    return (
      <div className="max-w-6xl mx-auto py-2">
        <PermissionDeniedState description={effectiveLoadError} />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 min-w-0 overflow-x-clip">
      <div className="glass-card rounded-3xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-bold text-slate-900 break-words">
            {roleScope === 'gtk'
              ? 'Biodata & Dokumen GTK Mandiri'
              : 'Biodata & Dokumen Orang Tua / Wali Mandiri'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            {roleScope === 'gtk'
              ? 'Kelola biodata pribadi, kepegawaian, dan dokumen pendukung Anda secara mandiri.'
              : 'Kelola biodata pribadi dan dokumen pendukung orang tua/wali Anda secara mandiri.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href={biodataHref}
            className={`min-h-[40px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
              section === 'biodata'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <User className="w-3.5 h-3.5 shrink-0" /> Biodata Lengkap
          </Link>
          <Link
            href={dokumenHref}
            className={`min-h-[40px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
              section === 'dokumen'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" /> Scan Dokumen Pribadi
          </Link>
          <button
            type="button"
            onClick={() => void loadSelfData()}
            disabled={effectiveLoading || refreshing || effectiveLoadErrorStatus === 401}
            aria-label="Segarkan data"
            className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Segarkan</span>
          </button>
        </div>
      </div>

      {canReview && selectorOptions.length > 0 && (
        <EntitySelectorBar
          title={
            roleScope === 'gtk'
              ? 'Tinjau Biodata & Dokumen GTK (Admin/TU)'
              : 'Tinjau Biodata & Dokumen Orang Tua / Wali (Admin/TU)'
          }
          placeholder={
            roleScope === 'gtk'
              ? isMadrasah
                ? 'Cari nama GTK / NIP / PegID / NPK / NUPTK...'
                : 'Cari nama GTK / NIP / NUPTK...'
              : 'Cari nama orang tua / siswa...'
          }
          options={selectorOptions}
          selectedId={selectedEntityId}
          isInspectingOther={isInspectingOther}
          onSelect={handleSelectTargetEntity}
        />
      )}

      {effectiveLoadError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{effectiveLoadError}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {effectiveLoadErrorStatus === 401 ? (
              <Link
                href={loginHref}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-700 text-white font-semibold hover:bg-rose-800 transition"
              >
                <LogIn className="w-3.5 h-3.5" /> Masuk Kembali
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  void loadSelfData();
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-rose-200 font-semibold hover:bg-rose-100/60 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Coba Lagi
              </button>
            )}
          </div>
        </div>
      )}

      {toast && (
        <div
          role={toast.type === 'ok' ? 'status' : 'alert'}
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] p-3.5 sm:p-4 rounded-2xl border text-xs font-medium flex items-start justify-between gap-2.5 shadow-xl backdrop-blur-md transition-all ${
            toast.type === 'ok'
              ? 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
              : 'bg-rose-50/95 border-rose-200 text-rose-950'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="break-words leading-relaxed">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {!effectiveLoadError && roleScope === 'gtk' && !gtkData && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-5 sm:p-6 text-xs space-y-1.5">
          <p className="font-bold text-sm">
            {canReview ? 'Pilih GTK untuk Ditinjau' : 'Akun Belum Tertaut ke Data GTK'}
          </p>
          <p className="leading-relaxed">
            {canReview
              ? 'Akun Anda belum tertaut ke data GTK pribadi. Gunakan pemilih GTK di atas untuk meninjau dan memberikan catatan perbaikan pada biodata/dokumen GTK.'
              : 'Akun portal Anda saat ini belum ditautkan dengan data Guru/Tenaga Kependidikan oleh Admin/TU. Silakan hubungi Operator atau Tata Usaha untuk menautkan akun Anda di menu Manajemen SDM → Manajemen GTK.'}
          </p>
        </div>
      )}

      {!effectiveLoadError && roleScope === 'orang-tua' && guardians.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-5 sm:p-6 text-xs space-y-1.5">
          <p className="font-bold text-sm">
            {canReview
              ? 'Pilih Orang Tua / Wali untuk Ditinjau'
              : 'Akun Belum Tertaut ke Data Orang Tua / Wali'}
          </p>
          <p className="leading-relaxed">
            {canReview
              ? 'Akun Anda tidak tertaut sebagai Orang Tua/Wali pribadi. Gunakan pemilih Orang Tua/Wali di atas untuk meninjau dan memberikan catatan perbaikan.'
              : 'Akun portal Anda saat ini belum ditautkan dengan data Orang Tua/Wali Siswa oleh Admin/TU. Silakan hubungi Operator atau Tata Usaha untuk menautkan akun Anda di menu Manajemen SDM → Manajemen Orang Tua/Wali Siswa.'}
          </p>
        </div>
      )}

      {!effectiveLoadError && !isInspectingOther && gtkData && guardians.length > 0 && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Sinkronisasi Otomatis Aktif:</strong> Akun Anda terdaftar sebagai GTK sekaligus
            Orang Tua/Wali. Data <strong>Nama, No. HP, Email</strong> (dari Profil Akun),{' '}
            <strong>NIK, Alamat Domisili</strong>, serta dokumen <strong>KTP &amp; KK</strong>{' '}
            otomatis saling tersinkronisasi.
          </p>
        </div>
      )}

      {roleScope === 'gtk' && gtkData && (
        <ReviewSummaryBanner
          entityType="GTK"
          entityId={String(gtkData.teacher.id)}
          activeSection={section}
          otherSectionHref={section === 'biodata' ? dokumenHref : biodataHref}
          reviews={gtkReviews}
          canReview={canReview}
          unsentCount={unsentSession.unsentCount}
          onNotified={unsentSession.clearUnsent}
          onNotifyToast={showToast}
        />
      )}

      {roleScope === 'orang-tua' &&
        guardians.map((g) => (
          <ReviewSummaryBanner
            key={`banner-${g.id}`}
            entityType="ORANG_TUA"
            entityId={g.id}
            activeSection={section}
            otherSectionHref={section === 'biodata' ? dokumenHref : biodataHref}
            reviews={guardianReviewsById[g.id] || []}
            canReview={canReview}
            unsentCount={activeReviewEntity.id === g.id ? unsentSession.unsentCount : 0}
            onNotified={unsentSession.clearUnsent}
            onNotifyToast={showToast}
          />
        ))}

      {roleScope === 'gtk' && gtkData && section === 'biodata' && (
        <GtkBiodataSection
          gtkData={gtkData}
          gtkForm={gtkForm}
          setGtkForm={setGtkForm}
          savingGtk={savingGtk}
          onSubmit={handleSaveGtk}
          readOnly={isInspectingOther}
          reviews={gtkReviews}
          canReview={canReview}
          onRefreshReviews={() => loadSelfData()}
          onReviewSaved={unsentSession.markReviewSaved}
          onNotifyToast={showToast}
        />
      )}

      {roleScope === 'orang-tua' && guardians.length > 0 && section === 'biodata' && (
        <GuardianBiodataSection
          guardians={guardians}
          guardianForms={guardianForms}
          setGuardianForms={setGuardianForms}
          savingGuardianId={savingGuardianId}
          onSubmit={handleSaveGuardian}
          readOnly={isInspectingOther}
          reviewsById={guardianReviewsById}
          canReview={canReview}
          onRefreshReviews={() => loadSelfData()}
          onReviewSaved={unsentSession.markReviewSaved}
          onNotifyToast={showToast}
        />
      )}

      {section === 'dokumen' && (
        <SelfSdmDocumentsSection
          roleScope={roleScope}
          gtkData={gtkData}
          guardians={guardians}
          onRefresh={() => loadSelfData()}
          readOnly={isInspectingOther}
          gtkReviews={gtkReviews}
          guardianReviewsById={guardianReviewsById}
          canReview={canReview}
          onReviewSaved={unsentSession.markReviewSaved}
          onNotifyToast={showToast}
          onAuthError={(status) => {
            if (status === 401 || status === 403) {
              setGtkData(null);
              setGuardians([]);
            }
            setLoadErrorStatus(status);
            setLoadError(
              status === 401
                ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
                : 'Anda tidak memiliki izin mengakses atau mengelola dokumen ini.'
            );
          }}
        />
      )}

      <UnsentReviewLeaveModal {...unsentSession.modalProps} />
    </div>
  );
}
