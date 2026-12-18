'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Star,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { SignaturePad } from './signature-pad';
import {
  exportBukuTamuExcel,
  exportBukuTamuPdf,
  exportBukuTamuQrPosterPdf,
  type InstitutionHeaderInfo,
} from '@/lib/layanan/buku-tamu-export';
import {
  BUKU_TAMU_MAX_TOTAL_GUESTS,
  DAY_LABELS_ID,
  DEFAULT_SERVICE_HOURS,
  type BukuTamuClosedDate,
  type BukuTamuMasterOption,
  type BukuTamuVisit,
  type BukuTamuVisitMember,
  type BukuTamuVisitType,
  type ServiceHoursMap,
} from '@/lib/layanan/types';

interface BukuTamuPortalClientProps {
  mode: 'picket' | 'admin';
}

interface PermissionsState {
  canOperateToday: boolean;
  canOperateAll: boolean;
  canViewAll: boolean;
  canManageSettings: boolean;
  canTogglePublicFeedback: boolean;
  canDeletePermanent: boolean;
  isReadOnly: boolean;
}

interface ToastState {
  type: 'success' | 'error';
  message: string;
}

interface ConfirmDialogState {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

const DEFAULT_PERMISSIONS: PermissionsState = {
  canOperateToday: false,
  canOperateAll: false,
  canViewAll: false,
  canManageSettings: false,
  canTogglePublicFeedback: false,
  canDeletePermanent: false,
  isReadOnly: true,
};

function formatWib(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d) + ' WIB'
  );
}

function emptyMember(): BukuTamuVisitMember {
  return {
    full_name: '',
    role_or_note: '',
    phone_number: '',
    same_institution_as_leader: true,
    institution_name: '',
  };
}

function getStatusBadgeMeta(status: BukuTamuVisit['status']): { label: string; className: string } {
  switch (status) {
    case 'SEDANG_BERKUNJUNG':
      return { label: 'Belum Check-Out', className: 'bg-emerald-100 text-emerald-800' };
    case 'SELESAI':
      return { label: 'Selesai', className: 'bg-sky-100 text-sky-800' };
    case 'DITOLAK':
      return { label: 'Ditolak', className: 'bg-rose-100 text-rose-800' };
    default:
      return { label: 'Menunggu Verifikasi', className: 'bg-amber-100 text-amber-800' };
  }
}

export function BukuTamuPortalClient({ mode }: BukuTamuPortalClientProps) {
  const [activeTab, setActiveTab] = useState<'visits' | 'settings'>('visits');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const visitsAbortRef = useRef<AbortController | null>(null);
  const settingsAbortRef = useRef<AbortController | null>(null);

  const [todayDateWib, setTodayDateWib] = useState('');
  const [visits, setVisits] = useState<BukuTamuVisit[]>([]);
  const [permissions, setPermissions] = useState<PermissionsState>(DEFAULT_PERMISSIONS);
  const [prevAlerts, setPrevAlerts] = useState({ pendingCount: 0, unCheckedOutCount: 0 });

  // Filters & Pagination
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [unitFilter, setUnitFilter] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [debouncedSearchQ, setDebouncedSearchQ] = useState('');
  const [prevAlertsOnly, setPrevAlertsOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // Settings & Master data
  const [institutionInfo, setInstitutionInfo] = useState<InstitutionHeaderInfo>({ name: 'Madrasah' });
  const [serviceHoursDraft, setServiceHoursDraft] = useState<ServiceHoursMap>(DEFAULT_SERVICE_HOURS);
  const [serviceInfoDraft, setServiceInfoDraft] = useState('');
  const [guestRulesDraft, setGuestRulesDraft] = useState('');
  const [showPublicFeedbackDraft, setShowPublicFeedbackDraft] = useState(true);
  const [closedDates, setClosedDates] = useState<BukuTamuClosedDate[]>([]);
  const [categories, setCategories] = useState<BukuTamuMasterOption[]>([]);
  const [units, setUnits] = useState<BukuTamuMasterOption[]>([]);
  const [gtkList, setGtkList] = useState<Array<{ id: string; full_name: string }>>([]);

  // Settings busy states
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [savingGeneral, setSavingGeneral] = useState(false);
  const [addingClosedDate, setAddingClosedDate] = useState(false);
  const [addingMasterKind, setAddingMasterKind] = useState<'category' | 'unit' | null>(null);
  const [busySettingsKey, setBusySettingsKey] = useState<string | null>(null);
  const [exportingQr, setExportingQr] = useState(false);

  // Add closed date inputs
  const [newClosedStart, setNewClosedStart] = useState('');
  const [newClosedEnd, setNewClosedEnd] = useState('');
  const [newClosedReason, setNewClosedReason] = useState('');

  // Add master inputs
  const [newCatName, setNewCatName] = useState('');
  const [newUnitName, setNewUnitName] = useState('');

  // Modals
  const [showManualModal, setShowManualModal] = useState(false);
  const [editingVisit, setEditingVisit] = useState<BukuTamuVisit | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [rejectingVisit, setRejectingVisit] = useState<BukuTamuVisit | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [signatureModalVisit, setSignatureModalVisit] = useState<BukuTamuVisit | null>(null);
  const [signatureLoadState, setSignatureLoadState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Manual / Edit Form state
  const [fVisitType, setFVisitType] = useState<BukuTamuVisitType>('INDIVIDU');
  const [fGuestName, setFGuestName] = useState('');
  const [fInstitution, setFInstitution] = useState('');
  const [fPhone, setFPhone] = useState('');
  const [fCategoryId, setFCategoryId] = useState('');
  const [fUnitId, setFUnitId] = useState('');
  const [fTargetGtkId, setFTargetGtkId] = useState('');
  const [fPurpose, setFPurpose] = useState('');
  const [fMembers, setFMembers] = useState<BukuTamuVisitMember[]>([]);
  const [fSignature, setFSignature] = useState('');
  const [savingForm, setSavingForm] = useState(false);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ type, message });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4000);
  }, []);

  const closeManualModal = useCallback(() => {
    if (savingForm) return;
    setShowManualModal(false);
    setEditingVisit(null);
    setModalError(null);
    setFSignature('');
  }, [savingForm]);

  const closeRejectModal = useCallback(() => {
    if (rejectingVisit && busyId === rejectingVisit.id) return;
    setRejectingVisit(null);
    setRejectionReason('');
    setRejectError(null);
  }, [rejectingVisit, busyId]);

  const closeSignatureModal = useCallback(() => {
    setSignatureModalVisit(null);
    setSignatureLoadState('loading');
  }, []);

  const closeConfirmDialog = useCallback(() => {
    if (confirmBusy) return;
    setConfirmDialog(null);
  }, [confirmBusy]);

  const handleAuthStatus = useCallback(
    (status: number, serverError?: string): boolean => {
      if (status === 401) {
        setSessionExpired(true);
        setVisits([]);
        setPermissions(DEFAULT_PERMISSIONS);
        setShowManualModal(false);
        setEditingVisit(null);
        setRejectingVisit(null);
        setSignatureModalVisit(null);
        setConfirmDialog(null);
        setError('Sesi login Anda telah berakhir. Silakan login kembali untuk melanjutkan.');
        return true;
      }
      if (status === 403) {
        showToast(serverError || 'Anda tidak memiliki hak akses untuk melakukan aksi ini.', 'error');
        return true;
      }
      return false;
    },
    [showToast]
  );

  // Debounce pencarian agar tidak memicu race condition
  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearchQ(searchQ.trim());
    }, 300);
    return () => window.clearTimeout(t);
  }, [searchQ]);

  // Cleanup timer & abort controller saat unmount
  useEffect(() => {
    return () => {
      visitsAbortRef.current?.abort();
      settingsAbortRef.current?.abort();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Body scroll lock & Escape handler untuk semua modal
  const hasOpenModal = Boolean(
    showManualModal || rejectingVisit || signatureModalVisit || confirmDialog
  );

  useEffect(() => {
    if (!hasOpenModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmDialog) {
        closeConfirmDialog();
      } else if (signatureModalVisit) {
        closeSignatureModal();
      } else if (rejectingVisit) {
        closeRejectModal();
      } else if (showManualModal) {
        closeManualModal();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    hasOpenModal,
    confirmDialog,
    signatureModalVisit,
    rejectingVisit,
    showManualModal,
    closeConfirmDialog,
    closeSignatureModal,
    closeRejectModal,
    closeManualModal,
  ]);

  const fetchSettingsData = useCallback(async () => {
    settingsAbortRef.current?.abort();
    const controller = new AbortController();
    settingsAbortRef.current = controller;
    setLoadingSettings(true);
    try {
      const res = await fetch('/api/layanan/buku-tamu/settings', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (res.status === 401) {
        handleAuthStatus(401);
        return;
      }
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      setServiceHoursDraft(data.settings?.service_hours_json || DEFAULT_SERVICE_HOURS);
      setServiceInfoDraft(data.settings?.service_info_text || '');
      setGuestRulesDraft(data.settings?.guest_rules_text || '');
      setShowPublicFeedbackDraft(Boolean(data.settings?.show_public_feedback));
      setClosedDates(data.closedDates || []);
      setCategories(data.categories || []);
      setUnits(data.units || []);
      setGtkList(data.gtkList || []);
      if (data.institution) setInstitutionInfo(data.institution);
    } catch {
      // ignore abort/network error on secondary metadata
    } finally {
      if (settingsAbortRef.current === controller) {
        setLoadingSettings(false);
      }
    }
  }, [handleAuthStatus]);

  const fetchVisits = useCallback(async () => {
    visitsAbortRef.current?.abort();
    const controller = new AbortController();
    visitsAbortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('scope', mode === 'picket' ? 'today' : 'all');
      if (mode === 'admin') {
        if (prevAlertsOnly) {
          params.set('prevAlertsOnly', 'true');
        } else {
          if (dateFrom) params.set('dateFrom', dateFrom);
          if (dateTo) params.set('dateTo', dateTo);
          if (statusFilter !== 'ALL') params.set('status', statusFilter);
          if (categoryFilter) params.set('categoryId', categoryFilter);
          if (unitFilter) params.set('unitId', unitFilter);
        }
      } else {
        if (statusFilter !== 'ALL') params.set('status', statusFilter);
      }
      if (debouncedSearchQ) params.set('q', debouncedSearchQ);

      const res = await fetch(`/api/layanan/buku-tamu/visits?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;

      if (res.status === 401) {
        handleAuthStatus(401);
        return;
      }
      if (!res.ok) {
        setError(data.error || 'Gagal memuat data buku tamu.');
        setVisits([]);
        if (res.status === 403) {
          setPermissions(DEFAULT_PERMISSIONS);
        }
      } else {
        setSessionExpired(false);
        setVisits(data.visits || []);
        setTodayDateWib(data.todayDateWib || '');
        setPermissions(data.permissions || DEFAULT_PERMISSIONS);
        setPrevAlerts(data.previousDayAlerts || { pendingCount: 0, unCheckedOutCount: 0 });
        setPage(1);
      }
    } catch {
      if (!controller.signal.aborted) {
        setError('Terjadi kesalahan jaringan saat memuat Buku Tamu.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [
    mode,
    prevAlertsOnly,
    dateFrom,
    dateTo,
    statusFilter,
    categoryFilter,
    unitFilter,
    debouncedSearchQ,
    handleAuthStatus,
  ]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchSettingsData();
    }, 0);
    return () => window.clearTimeout(t);
  }, [fetchSettingsData]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchVisits();
    }, 0);
    return () => window.clearTimeout(t);
  }, [fetchVisits]);

  const canOperateCurrent = mode === 'picket' ? permissions.canOperateToday : permissions.canOperateAll;
  const effectiveTab = activeTab === 'settings' && mode === 'admin' && permissions.canManageSettings ? 'settings' : 'visits';

  const hasActiveFilters = Boolean(
    searchQ.trim() ||
      statusFilter !== 'ALL' ||
      prevAlertsOnly ||
      (mode === 'admin' && (dateFrom || dateTo || categoryFilter || unitFilter))
  );

  const resetFilters = () => {
    setSearchQ('');
    setDebouncedSearchQ('');
    setStatusFilter('ALL');
    setDateFrom('');
    setDateTo('');
    setCategoryFilter('');
    setUnitFilter('');
    setPrevAlertsOnly(false);
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(visits.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedVisits = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return visits.slice(start, start + pageSize);
  }, [visits, safePage, pageSize]);

  const statsSummary = useMemo(() => {
    let waiting = 0;
    let visiting = 0;
    let done = 0;
    let rejected = 0;
    let verifiedPeople = 0;
    for (const v of visits) {
      if (v.status === 'MENUNGGU_VERIFIKASI') waiting += 1;
      else if (v.status === 'SEDANG_BERKUNJUNG') {
        visiting += 1;
        verifiedPeople += Math.max(1, Number(v.total_guests) || 1);
      } else if (v.status === 'SELESAI') {
        done += 1;
        verifiedPeople += Math.max(1, Number(v.total_guests) || 1);
      } else if (v.status === 'DITOLAK') rejected += 1;
    }
    return { waiting, visiting, done, rejected, verifiedPeople };
  }, [visits]);

  const handleQuickAction = async (
    visit: BukuTamuVisit,
    action: 'verify' | 'restore' | 'checkout'
  ) => {
    if (!canOperateCurrent) {
      showToast('Anda tidak memiliki hak akses untuk memproses kunjungan.', 'error');
      return;
    }
    if (busyId) return;
    setBusyId(visit.id);
    try {
      const res = await fetch(`/api/layanan/buku-tamu/visits/${visit.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        showToast(data.error || 'Gagal memproses aksi.', 'error');
      } else {
        showToast(
          action === 'verify'
            ? `Tamu ${visit.guest_name} berhasil diverifikasi.`
            : action === 'restore'
              ? `Kunjungan ${visit.visit_code} dipulihkan ke Sedang Berkunjung.`
              : `Tamu ${visit.guest_name} berhasil Check-Out.`
        );
        void fetchVisits();
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat memproses aksi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperateCurrent) {
      setRejectError('Anda tidak memiliki izin menolak kunjungan.');
      return;
    }
    if (!rejectingVisit || busyId) return;
    const trimmedReason = rejectionReason.trim();
    if (!trimmedReason) {
      setRejectError('Alasan penolakan wajib diisi.');
      return;
    }
    setRejectError(null);
    setBusyId(rejectingVisit.id);
    try {
      const res = await fetch(`/api/layanan/buku-tamu/visits/${rejectingVisit.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', rejectionReason: trimmedReason }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        setRejectError(data.error || 'Gagal menolak kunjungan.');
      } else {
        setRejectingVisit(null);
        setRejectionReason('');
        setRejectError(null);
        showToast('Kunjungan ditandai Ditolak.');
        void fetchVisits();
      }
    } catch {
      setRejectError('Terjadi kesalahan jaringan saat menolak kunjungan.');
    } finally {
      setBusyId(null);
    }
  };

  const requestDeleteVisit = (visit: BukuTamuVisit) => {
    if (!permissions.canDeletePermanent) {
      showToast('Hapus permanen hanya diperbolehkan untuk Admin.', 'error');
      return;
    }
    setConfirmDialog({
      title: `Hapus Permanen ${visit.visit_code}?`,
      description: `Data kunjungan atas nama "${visit.guest_name}" beserta file tanda tangan digital di penyimpanan R2 akan dihapus permanen. Aksi ini tidak dapat dibatalkan.`,
      confirmLabel: 'Ya, Hapus Permanen',
      onConfirm: async () => {
        setBusyId(visit.id);
        try {
          const res = await fetch(`/api/layanan/buku-tamu/visits/${visit.id}`, { method: 'DELETE' });
          const data = await res.json().catch(() => ({}));
          if (handleAuthStatus(res.status, data.error)) return;
          if (!res.ok) {
            showToast(data.error || 'Gagal menghapus data kunjungan.', 'error');
          } else {
            showToast('Data kunjungan & TTD berhasil dihapus permanen.');
            void fetchVisits();
          }
        } catch {
          showToast('Terjadi kesalahan jaringan saat menghapus data.', 'error');
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const requestDeleteFeedback = (visit: BukuTamuVisit) => {
    if (!permissions.canDeletePermanent) {
      showToast('Hapus ulasan hanya diperbolehkan untuk Admin.', 'error');
      return;
    }
    setConfirmDialog({
      title: 'Hapus Rating & Kesan/Pesan?',
      description: `Rating dan ulasan dari "${visit.guest_name}" (${visit.visit_code}) akan dihapus dari sistem dan halaman publik.`,
      confirmLabel: 'Hapus Ulasan',
      onConfirm: async () => {
        setBusyId(visit.id);
        try {
          const res = await fetch(`/api/layanan/buku-tamu/visits/${visit.id}/feedback`, {
            method: 'DELETE',
          });
          const data = await res.json().catch(() => ({}));
          if (handleAuthStatus(res.status, data.error)) return;
          if (!res.ok) {
            showToast(data.error || 'Gagal menghapus ulasan.', 'error');
          } else {
            showToast('Rating & kesan/pesan berhasil dihapus.');
            void fetchVisits();
          }
        } catch {
          showToast('Terjadi kesalahan jaringan saat menghapus ulasan.', 'error');
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const openManualModal = () => {
    if (!canOperateCurrent) {
      showToast('Anda tidak memiliki izin menambahkan tamu manual.', 'error');
      return;
    }
    setEditingVisit(null);
    setModalError(null);
    setFVisitType('INDIVIDU');
    setFGuestName('');
    setFInstitution('');
    setFPhone('');
    setFCategoryId(categories.find((c) => c.is_active)?.id || categories[0]?.id || '');
    setFUnitId(units.find((u) => u.is_active)?.id || units[0]?.id || '');
    setFTargetGtkId('');
    setFPurpose('');
    setFMembers([]);
    setFSignature('');
    setShowManualModal(true);
  };

  const openEditModal = (visit: BukuTamuVisit) => {
    const canEditThis = canOperateCurrent && (visit.status !== 'SELESAI' || permissions.canOperateAll);
    if (!canEditThis) {
      showToast('Anda tidak memiliki izin mengedit data kunjungan ini.', 'error');
      return;
    }
    setEditingVisit(visit);
    setModalError(null);
    setFVisitType(visit.visit_type);
    setFGuestName(visit.guest_name);
    setFInstitution(visit.institution_name);
    setFPhone(visit.phone_number);
    setFCategoryId(visit.category_id || '');
    setFUnitId(visit.unit_id || '');
    setFTargetGtkId(visit.target_gtk_profile_id || '');
    setFPurpose(visit.purpose);
    setFMembers(visit.members ? visit.members.map((m) => ({ ...m })) : []);
    setFSignature('');
    setShowManualModal(true);
  };

  const handleSaveManualOrEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingForm) return;
    if (!canOperateCurrent) {
      setModalError('Anda tidak memiliki izin menyimpan data kunjungan.');
      return;
    }
    if (editingVisit && editingVisit.status === 'SELESAI' && !permissions.canOperateAll) {
      setModalError('Kunjungan yang sudah selesai hanya dapat dikoreksi oleh Admin atau TU.');
      return;
    }

    const trimmedName = fGuestName.trim();
    const trimmedInst = fInstitution.trim();
    const trimmedPurpose = fPurpose.trim();

    if (!trimmedName || !trimmedInst || !fCategoryId || !fUnitId || !trimmedPurpose) {
      setModalError('Nama tamu, asal instansi, kategori, unit tujuan, dan keperluan wajib diisi.');
      return;
    }
    if (fVisitType === 'ROMBONGAN') {
      if (fMembers.length < 1) {
        setModalError('Kunjungan rombongan minimal memiliki 1 anggota selain ketua.');
        return;
      }
      for (let i = 0; i < fMembers.length; i++) {
        const m = fMembers[i];
        if (!m.full_name.trim()) {
          setModalError(`Nama lengkap anggota rombongan ke-${i + 1} wajib diisi.`);
          return;
        }
        if (!m.same_institution_as_leader && !(m.institution_name || '').trim()) {
          setModalError(`Asal instansi anggota rombongan ke-${i + 1} wajib diisi.`);
          return;
        }
      }
    }

    setModalError(null);
    setSavingForm(true);
    try {
      const payload = {
        action: editingVisit ? 'edit' : undefined,
        visitType: fVisitType,
        guestName: trimmedName,
        institutionName: trimmedInst,
        phoneNumber: fPhone.trim(),
        categoryId: fCategoryId,
        unitId: fUnitId,
        targetGtkProfileId: fTargetGtkId || null,
        purpose: trimmedPurpose,
        members: fVisitType === 'ROMBONGAN' ? fMembers : [],
        signatureDataUrl: !editingVisit ? fSignature || null : undefined,
      };

      const url = editingVisit
        ? `/api/layanan/buku-tamu/visits/${editingVisit.id}`
        : '/api/layanan/buku-tamu/visits';
      const method = editingVisit ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        setModalError(data.error || 'Gagal menyimpan data kunjungan.');
      } else {
        setShowManualModal(false);
        setEditingVisit(null);
        setModalError(null);
        setFSignature('');
        showToast(
          editingVisit
            ? 'Data kunjungan berhasil diperbarui.'
            : `Tamu manual berhasil dicatat (${data.visitCode}).`
        );
        void fetchVisits();
      }
    } catch {
      setModalError('Terjadi kesalahan jaringan saat menyimpan data kunjungan.');
    } finally {
      setSavingForm(false);
    }
  };

  const handleExportPdf = async () => {
    if (!permissions.canViewAll || exportingPdf) return;
    const targetVisits =
      statusFilter === 'ALL' && !prevAlertsOnly
        ? visits.filter((v) => v.status === 'SEDANG_BERKUNJUNG' || v.status === 'SELESAI')
        : visits;
    if (targetVisits.length === 0) {
      showToast('Tidak ada data kunjungan yang sesuai filter untuk diekspor.', 'error');
      return;
    }
    setExportingPdf(true);
    try {
      const periodLabel =
        dateFrom || dateTo
          ? `${dateFrom || 'Awal'} s.d. ${dateTo || 'Sekarang'}`
          : mode === 'picket'
            ? todayDateWib
            : 'Semua Periode';
      await exportBukuTamuPdf({ visits: targetVisits, institution: institutionInfo, periodLabel });
    } catch {
      showToast('Gagal mengekspor PDF Buku Tamu.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportExcel = () => {
    if (!permissions.canViewAll) return;
    const targetVisits =
      statusFilter === 'ALL' && !prevAlertsOnly
        ? visits.filter((v) => v.status === 'SEDANG_BERKUNJUNG' || v.status === 'SELESAI')
        : visits;
    if (targetVisits.length === 0) {
      showToast('Tidak ada data kunjungan yang sesuai filter untuk diekspor.', 'error');
      return;
    }
    try {
      exportBukuTamuExcel(targetVisits);
    } catch {
      showToast('Gagal mengekspor Excel Buku Tamu.', 'error');
    }
  };

  const handleExportQrPoster = async () => {
    if (!permissions.canManageSettings || exportingQr) return;
    setExportingQr(true);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      await exportBukuTamuQrPosterPdf({
        institution: institutionInfo,
        publicUrl: `${origin}/buku-tamu`,
      });
    } catch {
      showToast('Gagal membuat Poster QR PDF.', 'error');
    } finally {
      setExportingQr(false);
    }
  };

  const handleSaveGeneralSettings = async () => {
    if (!permissions.canManageSettings || savingGeneral || loadingSettings) return;
    for (const dayKey of ['1', '2', '3', '4', '5', '6', '7']) {
      const s = serviceHoursDraft[dayKey];
      if (s?.enabled && s.open && s.close && s.close <= s.open) {
        showToast(
          `Jam tutup hari ${DAY_LABELS_ID[dayKey]} harus lebih akhir daripada jam buka.`,
          'error'
        );
        return;
      }
    }

    setSavingGeneral(true);
    try {
      const res = await fetch('/api/layanan/buku-tamu/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_general',
          serviceHours: serviceHoursDraft,
          serviceInfoText: serviceInfoDraft,
          guestRulesText: guestRulesDraft,
          showPublicFeedback: showPublicFeedbackDraft,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        showToast(data.error || 'Gagal menyimpan pengaturan.', 'error');
      } else {
        showToast('Pengaturan layanan Buku Tamu berhasil disimpan.');
        void fetchSettingsData();
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat menyimpan pengaturan.', 'error');
    } finally {
      setSavingGeneral(false);
    }
  };

  const handleAddClosedDate = async () => {
    if (!permissions.canManageSettings || addingClosedDate) return;
    if (!newClosedStart) {
      showToast('Pilih tanggal mulai tutup layanan terlebih dahulu.', 'error');
      return;
    }
    if (newClosedEnd && newClosedEnd < newClosedStart) {
      showToast('Tanggal selesai tidak boleh sebelum tanggal mulai.', 'error');
      return;
    }
    setAddingClosedDate(true);
    try {
      const res = await fetch('/api/layanan/buku-tamu/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add_closed_date',
          startDate: newClosedStart,
          endDate: newClosedEnd || newClosedStart,
          reason: newClosedReason.trim() || 'Layanan buku tamu ditutup',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        showToast(data.error || 'Gagal menambah tanggal tutup.', 'error');
      } else {
        setNewClosedStart('');
        setNewClosedEnd('');
        setNewClosedReason('');
        showToast('Tanggal tutup layanan ditambahkan.');
        void fetchSettingsData();
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat menambah tanggal tutup.', 'error');
    } finally {
      setAddingClosedDate(false);
    }
  };

  const requestDeleteClosedDate = (cd: BukuTamuClosedDate) => {
    if (!permissions.canManageSettings) return;
    const label = cd.start_date === cd.end_date ? cd.start_date : `${cd.start_date} s.d. ${cd.end_date}`;
    setConfirmDialog({
      title: 'Hapus Jadwal Tutup Layanan?',
      description: `Jadwal tutup layanan tanggal ${label} (${cd.reason}) akan dihapus.`,
      confirmLabel: 'Hapus Jadwal',
      onConfirm: async () => {
        setBusySettingsKey(`closed:${cd.id}`);
        try {
          const res = await fetch('/api/layanan/buku-tamu/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete_closed_date', id: cd.id }),
          });
          const data = await res.json().catch(() => ({}));
          if (handleAuthStatus(res.status, data.error)) return;
          if (!res.ok) {
            showToast(data.error || 'Gagal menghapus tanggal tutup.', 'error');
          } else {
            showToast('Tanggal tutup layanan dihapus.');
            void fetchSettingsData();
          }
        } catch {
          showToast('Terjadi kesalahan jaringan saat menghapus tanggal tutup.', 'error');
        } finally {
          setBusySettingsKey(null);
        }
      },
    });
  };

  const handleAddMaster = async (kind: 'category' | 'unit') => {
    if (!permissions.canManageSettings || addingMasterKind) return;
    const name = kind === 'category' ? newCatName.trim() : newUnitName.trim();
    if (!name) {
      showToast(`Nama ${kind === 'category' ? 'kategori' : 'unit tujuan'} wajib diisi.`, 'error');
      return;
    }
    setAddingMasterKind(kind);
    try {
      const res = await fetch('/api/layanan/buku-tamu/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'upsert_master', kind, name, isActive: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        showToast(data.error || 'Gagal menambah item.', 'error');
      } else {
        if (kind === 'category') setNewCatName('');
        else setNewUnitName('');
        showToast(`${kind === 'category' ? 'Kategori' : 'Unit tujuan'} berhasil ditambahkan.`);
        void fetchSettingsData();
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat menambah item.', 'error');
    } finally {
      setAddingMasterKind(null);
    }
  };

  const handleToggleMaster = async (kind: 'category' | 'unit', item: BukuTamuMasterOption) => {
    const key = `${kind}:${item.id}`;
    if (!permissions.canManageSettings || busySettingsKey) return;
    setBusySettingsKey(key);
    try {
      const res = await fetch('/api/layanan/buku-tamu/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_master',
          kind,
          id: item.id,
          name: item.name,
          sortOrder: item.sort_order,
          isActive: !item.is_active,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        showToast(data.error || 'Gagal memperbarui status item.', 'error');
      } else {
        showToast(`"${item.name}" ${item.is_active ? 'dinonaktifkan' : 'diaktifkan'}.`);
        void fetchSettingsData();
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat memperbarui status item.', 'error');
    } finally {
      setBusySettingsKey(null);
    }
  };

  const requestDeleteMaster = (kind: 'category' | 'unit', item: BukuTamuMasterOption) => {
    if (!permissions.canManageSettings) return;
    setConfirmDialog({
      title: `Hapus ${kind === 'category' ? 'Kategori' : 'Unit Tujuan'}?`,
      description: `Item "${item.name}" akan dihapus permanen dari daftar master.`,
      confirmLabel: 'Hapus Item',
      onConfirm: async () => {
        setBusySettingsKey(`${kind}:${item.id}`);
        try {
          const res = await fetch('/api/layanan/buku-tamu/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete_master', kind, id: item.id }),
          });
          const data = await res.json().catch(() => ({}));
          if (handleAuthStatus(res.status, data.error)) return;
          if (!res.ok) {
            showToast(data.error || 'Tidak dapat menghapus item.', 'error');
          } else {
            showToast(`"${item.name}" berhasil dihapus.`);
            void fetchSettingsData();
          }
        } catch {
          showToast('Terjadi kesalahan jaringan saat menghapus item.', 'error');
        } finally {
          setBusySettingsKey(null);
        }
      },
    });
  };

  return (
    <div className="space-y-5 min-w-0 max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 flex items-center gap-2">
              <BookOpenCheck className="w-6 h-6 text-emerald-600 shrink-0" />
              <span>
                {mode === 'picket'
                  ? `Buku Tamu Hari Ini (${todayDateWib || 'WIB'})`
                  : 'Manajemen Buku Tamu Digital'}
              </span>
            </h1>
            {!loading && !sessionExpired && permissions.isReadOnly && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                <Lock className="w-3 h-3" />
                Mode Hanya Lihat
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {mode === 'picket'
              ? 'Verifikasi kehadiran tamu, check-out, dan input tamu manual pada jadwal piket hari ini.'
              : 'Riwayat lengkap kunjungan tamu, ekspor PDF/Excel resmi, dan pengaturan jadwal layanan.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canOperateCurrent && !sessionExpired && (
            <button
              type="button"
              onClick={openManualModal}
              className="inline-flex items-center gap-1.5 min-h-[38px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              <Plus className="w-4 h-4" />
              Tambah Tamu Manual
            </button>
          )}
          {mode === 'admin' && permissions.canViewAll && !sessionExpired && (
            <>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={exportingPdf || loading}
                className="inline-flex items-center gap-1.5 min-h-[38px] bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold px-3.5 py-2 rounded-xl transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
              >
                {exportingPdf ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileText className="w-4 h-4" />
                )}
                Ekspor PDF
              </button>
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={loading}
                className="inline-flex items-center gap-1.5 min-h-[38px] bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-bold px-3.5 py-2 rounded-xl transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Ekspor Excel
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void fetchVisits()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 min-h-[38px] bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-200 text-slate-700 text-xs font-semibold px-3 py-2 rounded-xl transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>
      </div>

      {/* Session Expired Banner (401) */}
      {sessionExpired && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-xs text-rose-900 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <strong>Sesi Login Berakhir:</strong> Silakan login kembali untuk melanjutkan pengelolaan Buku Tamu.
            </div>
          </div>
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition"
          >
            <LogIn className="w-3.5 h-3.5" />
            Login Ulang
          </Link>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-3 ${
            toast.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {toast.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span className="break-words">{toast.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="p-1 rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Tabs khusus mode admin */}
      {mode === 'admin' && permissions.canManageSettings && !sessionExpired && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
          <button
            type="button"
            onClick={() => setActiveTab('visits')}
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-xl text-xs font-bold transition ${
              effectiveTab === 'visits'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Daftar & Riwayat Tamu
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-xl text-xs font-bold transition ${
              effectiveTab === 'settings'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            Pengaturan & Poster QR
          </button>
        </div>
      )}

      {effectiveTab === 'visits' ? (
        <div className="space-y-4">
          {/* Peringatan Hari Sebelumnya (Admin / TU / Kepmad) */}
          {mode === 'admin' &&
            !sessionExpired &&
            (prevAlerts.pendingCount > 0 || prevAlerts.unCheckedOutCount > 0) && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-900 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <strong>Perhatian Data Hari Sebelumnya:</strong> Terdapat{' '}
                    <strong>{prevAlerts.pendingCount}</strong> tamu belum diverifikasi dan{' '}
                    <strong>{prevAlerts.unCheckedOutCount}</strong> tamu belum check-out dari
                    hari-hari sebelumnya.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPrevAlertsOnly((v) => !v)}
                  className="min-h-[36px] text-xs font-bold px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white transition"
                >
                  {prevAlertsOnly ? 'Tampilkan Semua Data' : 'Tampilkan Data Bermasalah'}
                </button>
              </div>
            )}

          {/* Ringkasan KPI */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5">
              <div className="text-[11px] font-semibold text-amber-700">Menunggu Verifikasi</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {statsSummary.waiting}
              </div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5">
              <div className="text-[11px] font-semibold text-emerald-700">
                Sedang Berkunjung (Belum Check-Out)
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {statsSummary.visiting}
              </div>
            </div>
            <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-3.5">
              <div className="text-[11px] font-semibold text-sky-700">Selesai (Check-Out)</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {statsSummary.done}
              </div>
            </div>
            <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-3.5">
              <div className="text-[11px] font-semibold text-rose-700">Ditolak</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {statsSummary.rejected}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 col-span-2 sm:col-span-1">
              <div className="text-[11px] font-semibold text-slate-600">Total Orang Terverifikasi</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {statsSummary.verifiedPeople}
              </div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5 min-w-0">
            <div
              className={`grid gap-2.5 min-w-0 ${
                mode === 'picket'
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-6'
              }`}
            >
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-semibold text-slate-600">Pencarian</label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    placeholder="Nama, kode, instansi..."
                    className="w-full min-w-0 rounded-xl border border-slate-300 pl-8 pr-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-semibold text-slate-600">Status</label>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setPrevAlertsOnly(false);
                    setStatusFilter(e.target.value);
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                >
                  <option value="ALL">
                    {mode === 'admin' ? 'Semua Status (Ekspor: Terverifikasi)' : 'Semua Status Hari Ini'}
                  </option>
                  <option value="VERIFIED_ONLY">Terverifikasi Saja</option>
                  <option value="MENUNGGU_VERIFIKASI">Menunggu Verifikasi</option>
                  <option value="SEDANG_BERKUNJUNG">Sedang Berkunjung (Belum Check-Out)</option>
                  <option value="SELESAI">Selesai</option>
                  <option value="DITOLAK">Ditolak</option>
                </select>
              </div>
              {mode === 'admin' && (
                <>
                  <div className="space-y-1 min-w-0">
                    <label className="text-[11px] font-semibold text-slate-600">Dari Tanggal</label>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => {
                        setPrevAlertsOnly(false);
                        setDateFrom(e.target.value);
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <label className="text-[11px] font-semibold text-slate-600">Sampai Tanggal</label>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => {
                        setPrevAlertsOnly(false);
                        setDateTo(e.target.value);
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <label className="text-[11px] font-semibold text-slate-600">Kategori Tamu</label>
                    <select
                      value={categoryFilter}
                      onChange={(e) => {
                        setPrevAlertsOnly(false);
                        setCategoryFilter(e.target.value);
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                    >
                      <option value="">Semua Kategori</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1 min-w-0">
                    <label className="text-[11px] font-semibold text-slate-600">Unit Tujuan</label>
                    <select
                      value={unitFilter}
                      onChange={(e) => {
                        setPrevAlertsOnly(false);
                        setUnitFilter(e.target.value);
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                    >
                      <option value="">Semua Unit</option>
                      {units.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}
            </div>
            {hasActiveFilters && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 text-xs">
                <span className="text-slate-500">
                  Menampilkan <strong>{visits.length}</strong> data sesuai filter aktif.
                </span>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-emerald-700 hover:text-emerald-800 font-semibold hover:underline"
                >
                  Reset Filter
                </button>
              </div>
            )}
          </div>

          {error && !sessionExpired && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-center justify-between gap-3"
            >
              <span className="break-words">{error}</span>
              <button
                type="button"
                onClick={() => void fetchVisits()}
                className="shrink-0 text-xs font-bold px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {/* Data Container: Mobile Cards + Desktop Table + Pagination */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            {loading ? (
              <div className="p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Memuat data Buku Tamu...
              </div>
            ) : visits.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <BookOpenCheck className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-semibold text-slate-700">
                  Belum ada data kunjungan sesuai filter saat ini.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"
                  >
                    Tampilkan semua data
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Mobile Responsive Cards (< md) */}
                <div className="md:hidden divide-y divide-slate-200">
                  {paginatedVisits.map((v) => {
                    const canEditThis =
                      canOperateCurrent && (v.status !== 'SELESAI' || permissions.canOperateAll);
                    const badge = getStatusBadgeMeta(v.status);

                    return (
                      <div key={v.id} className="p-4 space-y-3 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-mono font-bold text-slate-900">{v.visit_code}</div>
                            <div className="text-[11px] text-slate-500">
                              {v.visit_date} • {v.source === 'MANUAL' ? 'Input Manual' : 'Form Publik'}
                            </div>
                          </div>
                          <span
                            className={`inline-flex shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>

                        <div className="space-y-1">
                          <div className="font-bold text-sm text-slate-900 break-words">
                            {v.guest_name}
                            {v.visit_type === 'ROMBONGAN' && (
                              <span className="ml-1.5 inline-flex px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                                Rombongan ({v.total_guests} org)
                              </span>
                            )}
                          </div>
                          <div className="text-slate-600 break-words">{v.institution_name}</div>
                          <div className="text-[11px] text-slate-500 break-words">
                            {v.category_name_snapshot} • HP: {v.phone_number}
                          </div>
                          {v.members && v.members.length > 0 && (
                            <details className="pt-1">
                              <summary className="cursor-pointer text-[11px] font-semibold text-emerald-700">
                                Lihat {v.members.length} anggota rombongan
                              </summary>
                              <ul className="mt-1 pl-4 list-disc text-[11px] text-slate-600 space-y-0.5">
                                {v.members.map((m, mi) => (
                                  <li key={m.id || mi}>
                                    <strong>{m.full_name}</strong>
                                    {m.role_or_note ? ` (${m.role_or_note})` : ''}
                                    {!m.same_institution_as_leader && m.institution_name
                                      ? ` — ${m.institution_name}`
                                      : ''}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </div>

                        <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5 space-y-1">
                          <div className="font-semibold text-slate-800">
                            {v.unit_name_snapshot}
                            {v.target_gtk_name_snapshot && (
                              <span className="text-emerald-700 font-medium">
                                {' '}
                                — GTK: {v.target_gtk_name_snapshot}
                              </span>
                            )}
                          </div>
                          <p className="text-slate-600 whitespace-pre-line break-words">{v.purpose}</p>
                          <div className="text-[11px] text-slate-500 pt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>Masuk: {formatWib(v.verified_at || v.submitted_at)}</span>
                            {v.checked_out_at && <span>Keluar: {formatWib(v.checked_out_at)}</span>}
                          </div>
                          {v.rejection_reason && (
                            <div className="text-[11px] text-rose-600 break-words">
                              Alasan tolak: {v.rejection_reason}
                            </div>
                          )}
                        </div>

                        {v.rating !== null && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50/70 border border-amber-100 px-3 py-2">
                            <div className="space-y-0.5 min-w-0">
                              <div className="inline-flex items-center gap-1 font-bold text-amber-700">
                                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                                {v.rating}/5
                                {v.feedback_is_anonymous && (
                                  <span className="text-[10px] text-slate-500 font-normal">(Anonim)</span>
                                )}
                              </div>
                              {v.feedback_text && (
                                <p className="text-[11px] text-slate-700 break-words">
                                  &ldquo;{v.feedback_text}&rdquo;
                                </p>
                              )}
                            </div>
                            {permissions.canDeletePermanent && (
                              <button
                                type="button"
                                onClick={() => requestDeleteFeedback(v)}
                                disabled={busyId === v.id}
                                className="min-h-[32px] px-2 text-[11px] font-semibold text-rose-600 hover:underline"
                              >
                                Hapus Ulasan
                              </button>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {v.signature_r2_key && (
                            <button
                              type="button"
                              onClick={() => {
                                setSignatureLoadState('loading');
                                setSignatureModalVisit(v);
                              }}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              TTD
                            </button>
                          )}

                          {canOperateCurrent && v.status === 'MENUNGGU_VERIFIKASI' && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleQuickAction(v, 'verify')}
                                disabled={busyId === v.id}
                                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Verifikasi
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingVisit(v);
                                  setRejectionReason('');
                                  setRejectError(null);
                                }}
                                disabled={busyId === v.id}
                                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 border border-rose-200 text-xs font-semibold"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Tolak
                              </button>
                            </>
                          )}

                          {canOperateCurrent && v.status === 'SEDANG_BERKUNJUNG' && (
                            <button
                              type="button"
                              onClick={() => void handleQuickAction(v, 'checkout')}
                              disabled={busyId === v.id}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-bold"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              Check-Out
                            </button>
                          )}

                          {canOperateCurrent && v.status === 'DITOLAK' && (
                            <button
                              type="button"
                              onClick={() => void handleQuickAction(v, 'restore')}
                              disabled={busyId === v.id}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-800 border border-amber-200 text-xs font-semibold"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Pulihkan
                            </button>
                          )}

                          {canEditThis && (
                            <button
                              type="button"
                              onClick={() => openEditModal(v)}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Edit
                            </button>
                          )}

                          {permissions.canDeletePermanent && (
                            <button
                              type="button"
                              onClick={() => requestDeleteVisit(v)}
                              disabled={busyId === v.id}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Hapus
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3.5 py-3 font-semibold">Kode & Waktu</th>
                        <th className="px-3.5 py-3 font-semibold">Tamu & Instansi</th>
                        <th className="px-3.5 py-3 font-semibold">Tujuan & Keperluan</th>
                        <th className="px-3.5 py-3 font-semibold">Status</th>
                        <th className="px-3.5 py-3 font-semibold">Ulasan</th>
                        <th className="px-3.5 py-3 font-semibold text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedVisits.map((v) => {
                        const canEditThis =
                          canOperateCurrent &&
                          (v.status !== 'SELESAI' || permissions.canOperateAll);
                        const badge = getStatusBadgeMeta(v.status);

                        return (
                          <tr key={v.id} className="hover:bg-slate-50/70 align-top">
                            <td className="px-3.5 py-3 whitespace-nowrap">
                              <div className="font-mono font-bold text-slate-900">{v.visit_code}</div>
                              <div className="text-[11px] text-slate-500">{v.visit_date}</div>
                              <div className="text-[10px] text-slate-400">
                                {v.source === 'MANUAL' ? 'Input Manual' : 'Form Publik'}
                              </div>
                            </td>
                            <td className="px-3.5 py-3">
                              <div className="font-bold text-slate-900">
                                {v.guest_name}
                                {v.visit_type === 'ROMBONGAN' && (
                                  <span className="ml-1.5 inline-flex px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                                    Rombongan ({v.total_guests} org)
                                  </span>
                                )}
                              </div>
                              <div className="text-slate-600">{v.institution_name}</div>
                              <div className="text-[11px] text-slate-500">
                                {v.category_name_snapshot} • HP: {v.phone_number}
                              </div>
                              {v.members && v.members.length > 0 && (
                                <details className="mt-1">
                                  <summary className="cursor-pointer text-[11px] font-semibold text-emerald-700">
                                    Lihat {v.members.length} anggota rombongan
                                  </summary>
                                  <ul className="mt-1 pl-3 list-disc text-[11px] text-slate-600 space-y-0.5">
                                    {v.members.map((m, mi) => (
                                      <li key={m.id || mi}>
                                        <strong>{m.full_name}</strong>
                                        {m.role_or_note ? ` (${m.role_or_note})` : ''}
                                        {!m.same_institution_as_leader && m.institution_name
                                          ? ` — ${m.institution_name}`
                                          : ''}
                                      </li>
                                    ))}
                                  </ul>
                                </details>
                              )}
                            </td>
                            <td className="px-3.5 py-3 max-w-xs">
                              <div className="font-semibold text-slate-800">
                                {v.unit_name_snapshot}
                              </div>
                              {v.target_gtk_name_snapshot && (
                                <div className="text-[11px] text-emerald-700 font-medium">
                                  GTK: {v.target_gtk_name_snapshot}
                                </div>
                              )}
                              <p className="text-slate-600 mt-0.5 whitespace-pre-line break-words">{v.purpose}</p>
                            </td>
                            <td className="px-3.5 py-3 whitespace-nowrap space-y-1">
                              <span
                                className={`inline-flex px-2.5 py-0.5 rounded-full text-[10px] font-bold ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                              <div className="text-[10px] text-slate-500">
                                Masuk: {formatWib(v.verified_at || v.submitted_at)}
                              </div>
                              {v.checked_out_at && (
                                <div className="text-[10px] text-slate-500">
                                  Keluar: {formatWib(v.checked_out_at)}
                                </div>
                              )}
                              {v.rejection_reason && (
                                <div className="text-[10px] text-rose-600 max-w-[160px] whitespace-normal">
                                  Alasan: {v.rejection_reason}
                                </div>
                              )}
                            </td>
                            <td className="px-3.5 py-3 max-w-[180px]">
                              {v.rating !== null ? (
                                <div className="space-y-1">
                                  <div className="inline-flex items-center gap-1 font-bold text-amber-600">
                                    <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                                    {v.rating}/5
                                    {v.feedback_is_anonymous && (
                                      <span className="text-[10px] text-slate-400 font-normal">
                                        (Anonim)
                                      </span>
                                    )}
                                  </div>
                                  {v.feedback_text && (
                                    <p className="text-[11px] text-slate-600 line-clamp-2">
                                      &ldquo;{v.feedback_text}&rdquo;
                                    </p>
                                  )}
                                  {permissions.canDeletePermanent && (
                                    <button
                                      type="button"
                                      onClick={() => requestDeleteFeedback(v)}
                                      disabled={busyId === v.id}
                                      className="text-[10px] font-semibold text-rose-600 hover:underline disabled:opacity-50"
                                    >
                                      Hapus Ulasan
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">-</span>
                              )}
                            </td>
                            <td className="px-3.5 py-3 text-right whitespace-nowrap">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                {v.signature_r2_key && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSignatureLoadState('loading');
                                      setSignatureModalVisit(v);
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium transition"
                                    title="Lihat Tanda Tangan"
                                  >
                                    <Eye className="w-3 h-3" />
                                    TTD
                                  </button>
                                )}

                                {canOperateCurrent && v.status === 'MENUNGGU_VERIFIKASI' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handleQuickAction(v, 'verify')}
                                      disabled={busyId === v.id}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-bold transition"
                                    >
                                      <CheckCircle2 className="w-3 h-3" />
                                      Verifikasi
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRejectingVisit(v);
                                        setRejectionReason('');
                                        setRejectError(null);
                                      }}
                                      disabled={busyId === v.id}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 border border-rose-200 text-[11px] font-semibold transition"
                                    >
                                      <XCircle className="w-3 h-3" />
                                      Tolak
                                    </button>
                                  </>
                                )}

                                {canOperateCurrent && v.status === 'SEDANG_BERKUNJUNG' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleQuickAction(v, 'checkout')}
                                    disabled={busyId === v.id}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-[11px] font-bold transition"
                                  >
                                    <LogOut className="w-3 h-3" />
                                    Check-Out
                                  </button>
                                )}

                                {canOperateCurrent && v.status === 'DITOLAK' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleQuickAction(v, 'restore')}
                                    disabled={busyId === v.id}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-800 border border-amber-200 text-[11px] font-semibold transition"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    Pulihkan
                                  </button>
                                )}

                                {canEditThis && (
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(v)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] transition"
                                    title="Edit Data"
                                    aria-label={`Edit kunjungan ${v.visit_code}`}
                                  >
                                    <Edit3 className="w-3 h-3" />
                                  </button>
                                )}

                                {permissions.canDeletePermanent && (
                                  <button
                                    type="button"
                                    onClick={() => requestDeleteVisit(v)}
                                    disabled={busyId === v.id}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-[11px] transition"
                                    title="Hapus Permanen (Admin)"
                                    aria-label={`Hapus permanen ${v.visit_code}`}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                {visits.length > 0 && (
                  <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="text-slate-600">
                      Menampilkan{' '}
                      <strong>{(safePage - 1) * pageSize + 1}</strong>–
                      <strong>{Math.min(safePage * pageSize, visits.length)}</strong> dari{' '}
                      <strong>{visits.length}</strong> kunjungan
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-slate-600">
                        <span>Per halaman:</span>
                        <select
                          value={pageSize}
                          onChange={(e) => {
                            setPageSize(Number(e.target.value));
                            setPage(1);
                          }}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          <option value={10}>10</option>
                          <option value={20}>20</option>
                          <option value={50}>50</option>
                        </select>
                      </label>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          disabled={safePage <= 1}
                          className="inline-flex items-center justify-center min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700"
                          aria-label="Halaman sebelumnya"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <span className="px-2 font-semibold text-slate-700">
                          {safePage} / {totalPages}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                          disabled={safePage >= totalPages}
                          className="inline-flex items-center justify-center min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700"
                          aria-label="Halaman berikutnya"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        /* TAB PENGATURAN & POSTER QR */
        <div className="space-y-6">
          {/* Poster QR Siap Cetak */}
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <QrCode className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900">
                  Poster QR Code Buku Tamu (A4 Siap Cetak)
                </h2>
                <p className="text-xs text-slate-600">
                  Unduh poster PDF ber-kop madrasah berisi QR Code menuju halaman publik{' '}
                  <code>/buku-tamu</code> dan panduan 3 langkah untuk dipasang di meja piket/gerbang.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleExportQrPoster()}
              disabled={exportingQr}
              className="inline-flex items-center gap-2 min-h-[38px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-4 py-2 rounded-xl transition"
            >
              {exportingQr ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              Unduh Poster QR (PDF)
            </button>
          </div>

          {/* Jadwal Hari & Jam Layanan WIB + Info & Tata Tertib */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-5">
            <h2 className="text-sm font-bold text-slate-900">
              Jadwal Hari & Jam Layanan Publik (WIB) serta Informasi Halaman Publik
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {['1', '2', '3', '4', '5', '6', '7'].map((dayKey) => {
                const s = serviceHoursDraft[dayKey] || { enabled: false, open: '07:00', close: '15:00' };
                return (
                  <div
                    key={dayKey}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs min-w-0"
                  >
                    <label className="flex items-center gap-2 font-semibold text-slate-800 min-w-[84px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={s.enabled}
                        onChange={(e) =>
                          setServiceHoursDraft((prev) => ({
                            ...prev,
                            [dayKey]: { ...s, enabled: e.target.checked },
                          }))
                        }
                      />
                      {DAY_LABELS_ID[dayKey]}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="time"
                        disabled={!s.enabled}
                        value={s.open}
                        aria-label={`Jam buka ${DAY_LABELS_ID[dayKey]}`}
                        onChange={(e) =>
                          setServiceHoursDraft((prev) => ({
                            ...prev,
                            [dayKey]: { ...s, open: e.target.value },
                          }))
                        }
                        className="rounded-lg border border-slate-300 px-2 py-1 text-xs disabled:opacity-40"
                      />
                      <span>–</span>
                      <input
                        type="time"
                        disabled={!s.enabled}
                        value={s.close}
                        aria-label={`Jam tutup ${DAY_LABELS_ID[dayKey]}`}
                        onChange={(e) =>
                          setServiceHoursDraft((prev) => ({
                            ...prev,
                            [dayKey]: { ...s, close: e.target.value },
                          }))
                        }
                        className="rounded-lg border border-slate-300 px-2 py-1 text-xs disabled:opacity-40"
                      />
                      <span className="text-slate-400">WIB</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Keterangan / Sambutan Layanan Publik
                </label>
                <textarea
                  rows={4}
                  maxLength={1500}
                  value={serviceInfoDraft}
                  onChange={(e) => setServiceInfoDraft(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Tata Tertib Tamu (Tampil di Halaman Publik)
                </label>
                <textarea
                  rows={4}
                  maxLength={2000}
                  value={guestRulesDraft}
                  onChange={(e) => setGuestRulesDraft(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {permissions.canTogglePublicFeedback && (
              <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPublicFeedbackDraft}
                  onChange={(e) => setShowPublicFeedbackDraft(e.target.checked)}
                />
                Tampilkan isi teks Kesan & Pesan tamu di bagian statistik halaman publik (Khusus Admin)
              </label>
            )}

            <button
              type="button"
              onClick={() => void handleSaveGeneralSettings()}
              disabled={savingGeneral || loadingSettings}
              className="inline-flex items-center gap-2 min-h-[38px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-5 py-2 rounded-xl transition"
            >
              {(savingGeneral || loadingSettings) && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {loadingSettings ? 'Memuat Pengaturan...' : 'Simpan Pengaturan Umum'}
            </button>
          </div>

          {/* Tanggal / Rentang Tanggal Tutup */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">
              Tanggal / Rentang Tanggal Tutup Layanan Khusus (Libur / Cuti Bersama)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-semibold text-slate-600">Tanggal Mulai</label>
                <input
                  type="date"
                  value={newClosedStart}
                  onChange={(e) => setNewClosedStart(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-semibold text-slate-600">Tanggal Selesai (Opsional)</label>
                <input
                  type="date"
                  value={newClosedEnd}
                  onChange={(e) => setNewClosedEnd(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-semibold text-slate-600">Keterangan</label>
                <input
                  type="text"
                  maxLength={240}
                  value={newClosedReason}
                  onChange={(e) => setNewClosedReason(e.target.value)}
                  placeholder="Misal: Libur Semester"
                  className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => void handleAddClosedDate()}
                  disabled={addingClosedDate}
                  className="w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-4 py-2 rounded-xl transition"
                >
                  {addingClosedDate && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  + Tambah Tanggal Tutup
                </button>
              </div>
            </div>
            {closedDates.length > 0 && (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {closedDates.map((cd) => (
                  <div
                    key={cd.id}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 break-words">
                      <span className="font-bold text-slate-800">
                        {cd.start_date === cd.end_date
                          ? cd.start_date
                          : `${cd.start_date} s.d. ${cd.end_date}`}
                      </span>{' '}
                      — <span className="text-slate-600">{cd.reason}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => requestDeleteClosedDate(cd)}
                      disabled={busySettingsKey === `closed:${cd.id}`}
                      className="min-h-[30px] px-2 text-rose-600 hover:underline font-semibold disabled:opacity-40 shrink-0"
                    >
                      Hapus
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Master Kategori & Unit Tujuan */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Kategori */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 min-w-0">
              <h3 className="text-sm font-bold text-slate-900">Master Kategori Tamu</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAddMaster('category');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  maxLength={100}
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Tambah kategori baru..."
                  className="flex-1 min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={addingMasterKind === 'category'}
                  className="inline-flex items-center gap-1.5 min-h-[36px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-3.5 py-2 rounded-xl shrink-0"
                >
                  {addingMasterKind === 'category' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Tambah
                </button>
              </form>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {categories.map((c) => {
                  const isBusy = busySettingsKey === `category:${c.id}`;
                  return (
                    <div
                      key={c.id}
                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 break-words">
                        <span
                          className={
                            c.is_active ? 'font-semibold text-slate-800' : 'line-through text-slate-400'
                          }
                        >
                          {c.name}
                        </span>
                        <span className="ml-2 text-[10px] text-slate-400">
                          ({c.usage_count || 0}x dipakai)
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleToggleMaster('category', c)}
                          disabled={isBusy}
                          className="min-h-[30px] px-1.5 text-[11px] font-semibold text-sky-700 hover:underline disabled:opacity-40"
                        >
                          {c.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                        {(c.usage_count || 0) === 0 && (
                          <button
                            type="button"
                            onClick={() => requestDeleteMaster('category', c)}
                            disabled={isBusy}
                            className="min-h-[30px] px-1.5 text-[11px] font-semibold text-rose-600 hover:underline disabled:opacity-40"
                          >
                            Hapus
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Unit Tujuan */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 min-w-0">
              <h3 className="text-sm font-bold text-slate-900">Master Unit Tujuan</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAddMaster('unit');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  maxLength={100}
                  value={newUnitName}
                  onChange={(e) => setNewUnitName(e.target.value)}
                  placeholder="Tambah unit tujuan baru..."
                  className="flex-1 min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={addingMasterKind === 'unit'}
                  className="inline-flex items-center gap-1.5 min-h-[36px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-3.5 py-2 rounded-xl shrink-0"
                >
                  {addingMasterKind === 'unit' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Tambah
                </button>
              </form>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {units.map((u) => {
                  const isBusy = busySettingsKey === `unit:${u.id}`;
                  return (
                    <div
                      key={u.id}
                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 break-words">
                        <span
                          className={
                            u.is_active ? 'font-semibold text-slate-800' : 'line-through text-slate-400'
                          }
                        >
                          {u.name}
                        </span>
                        <span className="ml-2 text-[10px] text-slate-400">
                          ({u.usage_count || 0}x dipakai)
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleToggleMaster('unit', u)}
                          disabled={isBusy}
                          className="min-h-[30px] px-1.5 text-[11px] font-semibold text-sky-700 hover:underline disabled:opacity-40"
                        >
                          {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                        {(u.usage_count || 0) === 0 && (
                          <button
                            type="button"
                            onClick={() => requestDeleteMaster('unit', u)}
                            disabled={isBusy}
                            className="min-h-[30px] px-1.5 text-[11px] font-semibold text-rose-600 hover:underline disabled:opacity-40"
                          >
                            Hapus
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL TAMBAH MANUAL / EDIT */}
      {showManualModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="buku-tamu-manual-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeManualModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
        >
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 shrink-0">
              <h2
                id="buku-tamu-manual-modal-title"
                className="text-base font-bold text-slate-900 truncate"
              >
                {editingVisit
                  ? `Edit Kunjungan (${editingVisit.visit_code})`
                  : 'Tambah Tamu Manual (Langsung Terverifikasi)'}
              </h2>
              <button
                type="button"
                onClick={closeManualModal}
                disabled={savingForm}
                aria-label="Tutup modal"
                className="p-2 rounded-xl hover:bg-slate-100 disabled:opacity-40 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              id="buku-tamu-manual-form"
              onSubmit={handleSaveManualOrEdit}
              className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-4 text-xs"
            >
              {modalError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{modalError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700">Jenis Kunjungan</label>
                  <select
                    value={fVisitType}
                    onChange={(e) => {
                      const next = e.target.value as BukuTamuVisitType;
                      setFVisitType(next);
                      if (next === 'ROMBONGAN' && fMembers.length === 0) setFMembers([emptyMember()]);
                      if (next === 'INDIVIDU') setFMembers([]);
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2"
                  >
                    <option value="INDIVIDU">Individu</option>
                    <option value="ROMBONGAN">Rombongan (2–{BUKU_TAMU_MAX_TOTAL_GUESTS} Orang)</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Kategori Tamu *</label>
                  <select
                    required
                    value={fCategoryId}
                    onChange={(e) => setFCategoryId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2"
                  >
                    <option value="">-- Pilih Kategori --</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {!c.is_active ? '(Nonaktif)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Nama Tamu / Ketua *</label>
                  <input
                    required
                    maxLength={120}
                    value={fGuestName}
                    onChange={(e) => setFGuestName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Asal Instansi / Alamat *</label>
                  <input
                    required
                    maxLength={160}
                    value={fInstitution}
                    onChange={(e) => setFInstitution(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">No. HP / WA</label>
                  <input
                    type="tel"
                    maxLength={30}
                    value={fPhone}
                    onChange={(e) => setFPhone(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Unit Tujuan *</label>
                  <select
                    required
                    value={fUnitId}
                    onChange={(e) => setFUnitId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2"
                  >
                    <option value="">-- Pilih Unit --</option>
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} {!u.is_active ? '(Nonaktif)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">GTK yang Ditemui (Opsional)</label>
                  <select
                    value={fTargetGtkId}
                    onChange={(e) => setFTargetGtkId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2"
                  >
                    <option value="">-- Tidak memilih GTK tertentu --</option>
                    {gtkList.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {fVisitType === 'ROMBONGAN' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800">
                      Anggota Rombongan (Total: {1 + fMembers.length}/{BUKU_TAMU_MAX_TOTAL_GUESTS})
                    </span>
                    <button
                      type="button"
                      disabled={1 + fMembers.length >= BUKU_TAMU_MAX_TOTAL_GUESTS}
                      onClick={() =>
                        1 + fMembers.length < BUKU_TAMU_MAX_TOTAL_GUESTS &&
                        setFMembers((prev) => [...prev, emptyMember()])
                      }
                      className="min-h-[30px] px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-[11px] font-bold"
                    >
                      + Anggota
                    </button>
                  </div>
                  {fMembers.map((m, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-white p-2.5 rounded-lg border border-slate-200"
                    >
                      <input
                        required
                        maxLength={120}
                        placeholder="Nama Lengkap *"
                        value={m.full_name}
                        onChange={(e) =>
                          setFMembers((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, full_name: e.target.value } : x))
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                      />
                      <input
                        maxLength={120}
                        placeholder="Jabatan/Ket (Opsional)"
                        value={m.role_or_note || ''}
                        onChange={(e) =>
                          setFMembers((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, role_or_note: e.target.value } : x))
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                      />
                      <div className="flex gap-1">
                        <select
                          value={m.same_institution_as_leader ? 'same' : 'diff'}
                          onChange={(e) =>
                            setFMembers((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? {
                                      ...x,
                                      same_institution_as_leader: e.target.value === 'same',
                                      institution_name:
                                        e.target.value === 'same' ? '' : x.institution_name || '',
                                    }
                                  : x
                              )
                            )
                          }
                          className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                        >
                          <option value="same">Instansi sama</option>
                          <option value="diff">Instansi berbeda</option>
                        </select>
                        {fMembers.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setFMembers((prev) => prev.filter((_, i) => i !== idx))}
                            aria-label={`Hapus anggota ${idx + 1}`}
                            className="text-rose-600 hover:bg-rose-50 rounded-lg px-2"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {!m.same_institution_as_leader && (
                        <input
                          required
                          maxLength={160}
                          placeholder="Nama Asal Instansi Anggota *"
                          value={m.institution_name || ''}
                          onChange={(e) =>
                            setFMembers((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, institution_name: e.target.value } : x
                              )
                            )
                          }
                          className="sm:col-span-3 rounded-lg border border-slate-300 px-2.5 py-1.5"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="font-semibold text-slate-700">Keperluan *</label>
                  <span className="text-[10px] text-slate-400">{fPurpose.length}/600</span>
                </div>
                <textarea
                  required
                  rows={2}
                  maxLength={600}
                  value={fPurpose}
                  onChange={(e) => setFPurpose(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>

              {!editingVisit && (
                <SignaturePad
                  value={fSignature}
                  onChange={setFSignature}
                  required={false}
                  disabled={savingForm}
                  label="Tanda Tangan Digital"
                  helperText="Opsional pada input manual oleh petugas (boleh dikosongkan bila tamu sedang terburu-buru)."
                />
              )}
            </form>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3.5 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={closeManualModal}
                disabled={savingForm}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                form="buku-tamu-manual-form"
                disabled={savingForm}
                className="inline-flex items-center gap-1.5 min-h-[38px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-5 py-2 rounded-xl"
              >
                {savingForm && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Simpan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL TOLAK */}
      {rejectingVisit && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="buku-tamu-reject-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeRejectModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSubmitReject}
            className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3
                id="buku-tamu-reject-modal-title"
                className="text-base font-bold text-slate-900 truncate"
              >
                Tolak Kunjungan ({rejectingVisit.visit_code})
              </h3>
              <button
                type="button"
                onClick={closeRejectModal}
                disabled={busyId === rejectingVisit.id}
                aria-label="Tutup modal tolak"
                className="p-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {rejectError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
              >
                {rejectError}
              </div>
            )}
            <p className="text-xs text-slate-600">
              Tuliskan alasan penolakan untuk tamu <strong>{rejectingVisit.guest_name}</strong>:
            </p>
            <div className="space-y-1">
              <textarea
                required
                rows={3}
                maxLength={300}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Contoh: Tamu tidak hadir secara fisik di meja piket / input tidak valid."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-rose-500 focus:outline-none"
              />
              <div className="text-right text-[10px] text-slate-400">
                {rejectionReason.length}/300
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={closeRejectModal}
                disabled={busyId === rejectingVisit.id}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyId === rejectingVisit.id}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold"
              >
                {busyId === rejectingVisit.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Tolak Kunjungan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL LIHAT TTD PRIVAT */}
      {signatureModalVisit && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="buku-tamu-ttd-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeSignatureModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3
                  id="buku-tamu-ttd-modal-title"
                  className="text-sm font-bold text-slate-900 truncate"
                >
                  Tanda Tangan — {signatureModalVisit.guest_name}
                </h3>
                <p className="text-[11px] text-slate-500">{signatureModalVisit.visit_code}</p>
              </div>
              <button
                type="button"
                onClick={closeSignatureModal}
                aria-label="Tutup pratinjau tanda tangan"
                className="p-2 rounded-xl hover:bg-slate-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 min-h-[160px] flex items-center justify-center">
              {signatureLoadState === 'error' ? (
                <div className="text-center space-y-2 py-4">
                  <AlertCircle className="w-7 h-7 text-rose-500 mx-auto" />
                  <p className="text-xs font-semibold text-slate-700">
                    Gagal memuat gambar tanda tangan
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Sesi login mungkin berakhir atau berkas TTD tidak tersedia.
                  </p>
                </div>
              ) : (
                <>
                  {signatureLoadState === 'loading' && (
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Memuat tanda tangan...
                    </div>
                  )}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/layanan/buku-tamu/ttd/${encodeURIComponent(signatureModalVisit.id)}`}
                    alt={`Tanda tangan ${signatureModalVisit.guest_name}`}
                    onLoad={() => setSignatureLoadState('loaded')}
                    onError={() => setSignatureLoadState('error')}
                    className={`max-h-56 w-auto object-contain bg-white rounded-xl border border-slate-200 ${
                      signatureLoadState === 'loaded' ? 'block' : 'hidden'
                    }`}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL KONFIRMASI AKSI DESTRUKTIF */}
      {confirmDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="buku-tamu-confirm-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeConfirmDialog();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h3
                  id="buku-tamu-confirm-modal-title"
                  className="text-sm font-bold text-slate-900 break-words"
                >
                  {confirmDialog.title}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed break-words">
                  {confirmDialog.description}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={closeConfirmDialog}
                disabled={confirmBusy}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  if (confirmBusy) return;
                  setConfirmBusy(true);
                  try {
                    await confirmDialog.onConfirm();
                    setConfirmDialog(null);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold"
              >
                {confirmBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
