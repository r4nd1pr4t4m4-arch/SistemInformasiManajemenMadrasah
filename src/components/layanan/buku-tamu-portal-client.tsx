'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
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

export function BukuTamuPortalClient({ mode }: BukuTamuPortalClientProps) {
  const [activeTab, setActiveTab] = useState<'visits' | 'settings'>('visits');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [todayDateWib, setTodayDateWib] = useState('');
  const [visits, setVisits] = useState<BukuTamuVisit[]>([]);
  const [permissions, setPermissions] = useState<PermissionsState>({
    canOperateToday: false,
    canOperateAll: false,
    canViewAll: false,
    canManageSettings: false,
    canTogglePublicFeedback: false,
    canDeletePermanent: false,
    isReadOnly: true,
  });
  const [prevAlerts, setPrevAlerts] = useState({ pendingCount: 0, unCheckedOutCount: 0 });

  // Filters
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [unitFilter, setUnitFilter] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [prevAlertsOnly, setPrevAlertsOnly] = useState(false);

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
  const [rejectingVisit, setRejectingVisit] = useState<BukuTamuVisit | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [signatureModalVisit, setSignatureModalVisit] = useState<BukuTamuVisit | null>(null);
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

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3500);
  };

  const fetchSettingsData = useCallback(async () => {
    try {
      const res = await fetch('/api/layanan/buku-tamu/settings', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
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
      // ignore
    }
  }, []);

  const fetchVisits = useCallback(async () => {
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
      if (searchQ.trim()) params.set('q', searchQ.trim());

      const res = await fetch(`/api/layanan/buku-tamu/visits?${params.toString()}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal memuat data buku tamu.');
        setVisits([]);
      } else {
        setVisits(data.visits || []);
        setTodayDateWib(data.todayDateWib || '');
        setPermissions(data.permissions);
        setPrevAlerts(data.previousDayAlerts || { pendingCount: 0, unCheckedOutCount: 0 });
      }
    } catch {
      setError('Terjadi kesalahan jaringan saat memuat Buku Tamu.');
    } finally {
      setLoading(false);
    }
  }, [mode, prevAlertsOnly, dateFrom, dateTo, statusFilter, categoryFilter, unitFilter, searchQ]);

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
    setBusyId(visit.id);
    try {
      const res = await fetch(`/api/layanan/buku-tamu/visits/${visit.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Gagal memproses aksi.');
      } else {
        showToast(
          action === 'verify'
            ? `Tamu ${visit.guest_name} berhasil diverifikasi.`
            : action === 'restore'
              ? `Kunjungan ${visit.visit_code} dipulihkan ke Sedang Berkunjung.`
              : `Tamu ${visit.guest_name} berhasil Check-Out.`
        );
        fetchVisits();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingVisit || !rejectionReason.trim()) return;
    setBusyId(rejectingVisit.id);
    try {
      const res = await fetch(`/api/layanan/buku-tamu/visits/${rejectingVisit.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', rejectionReason: rejectionReason.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Gagal menolak kunjungan.');
      } else {
        setRejectingVisit(null);
        setRejectionReason('');
        showToast('Kunjungan ditandai Ditolak.');
        fetchVisits();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteVisit = async (visit: BukuTamuVisit) => {
    if (
      !window.confirm(
        `Hapus permanen kunjungan ${visit.visit_code} (${visit.guest_name}) beserta file TTD di R2? Aksi ini tidak dapat dibatalkan.`
      )
    ) {
      return;
    }
    setBusyId(visit.id);
    try {
      const res = await fetch(`/api/layanan/buku-tamu/visits/${visit.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) alert(data.error || 'Gagal menghapus data.');
      else {
        showToast('Data kunjungan & TTD berhasil dihapus permanen.');
        fetchVisits();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteFeedback = async (visit: BukuTamuVisit) => {
    if (!window.confirm(`Hapus rating & kesan/pesan dari ${visit.guest_name}?`)) return;
    setBusyId(visit.id);
    try {
      const res = await fetch(`/api/layanan/buku-tamu/visits/${visit.id}/feedback`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) alert(data.error || 'Gagal menghapus ulasan.');
      else {
        showToast('Rating & kesan/pesan berhasil dihapus.');
        fetchVisits();
      }
    } finally {
      setBusyId(null);
    }
  };

  const openManualModal = () => {
    setEditingVisit(null);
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
    setEditingVisit(visit);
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
    setSavingForm(true);
    try {
      const payload = {
        action: editingVisit ? 'edit' : undefined,
        visitType: fVisitType,
        guestName: fGuestName,
        institutionName: fInstitution,
        phoneNumber: fPhone,
        categoryId: fCategoryId,
        unitId: fUnitId,
        targetGtkProfileId: fTargetGtkId || null,
        purpose: fPurpose,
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
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Gagal menyimpan data kunjungan.');
      } else {
        setShowManualModal(false);
        setEditingVisit(null);
        showToast(
          editingVisit
            ? 'Data kunjungan berhasil diperbarui.'
            : `Tamu manual berhasil dicatat (${data.visitCode}).`
        );
        fetchVisits();
      }
    } finally {
      setSavingForm(false);
    }
  };

  const handleExportPdf = async () => {
    const targetVisits =
      statusFilter === 'ALL' && !prevAlertsOnly
        ? visits.filter((v) => v.status === 'SEDANG_BERKUNJUNG' || v.status === 'SELESAI')
        : visits;
    if (targetVisits.length === 0) {
      alert('Tidak ada data kunjungan yang sesuai filter untuk diekspor.');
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
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportExcel = () => {
    const targetVisits =
      statusFilter === 'ALL' && !prevAlertsOnly
        ? visits.filter((v) => v.status === 'SEDANG_BERKUNJUNG' || v.status === 'SELESAI')
        : visits;
    if (targetVisits.length === 0) {
      alert('Tidak ada data kunjungan yang sesuai filter untuk diekspor.');
      return;
    }
    exportBukuTamuExcel(targetVisits);
  };

  const handleExportQrPoster = async () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    await exportBukuTamuQrPosterPdf({
      institution: institutionInfo,
      publicUrl: `${origin}/buku-tamu`,
    });
  };

  const handleSaveGeneralSettings = async () => {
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
    const data = await res.json();
    if (!res.ok) alert(data.error || 'Gagal menyimpan pengaturan.');
    else {
      showToast('Pengaturan layanan Buku Tamu berhasil disimpan.');
      fetchSettingsData();
    }
  };

  const handleAddClosedDate = async () => {
    if (!newClosedStart) return;
    const res = await fetch('/api/layanan/buku-tamu/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_closed_date',
        startDate: newClosedStart,
        endDate: newClosedEnd || newClosedStart,
        reason: newClosedReason || 'Layanan buku tamu ditutup',
      }),
    });
    const data = await res.json();
    if (!res.ok) alert(data.error || 'Gagal menambah tanggal tutup.');
    else {
      setNewClosedStart('');
      setNewClosedEnd('');
      setNewClosedReason('');
      showToast('Tanggal tutup layanan ditambahkan.');
      fetchSettingsData();
    }
  };

  const handleDeleteClosedDate = async (id: string) => {
    const res = await fetch('/api/layanan/buku-tamu/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_closed_date', id }),
    });
    if (res.ok) fetchSettingsData();
  };

  const handleAddMaster = async (kind: 'category' | 'unit') => {
    const name = kind === 'category' ? newCatName.trim() : newUnitName.trim();
    if (!name) return;
    const res = await fetch('/api/layanan/buku-tamu/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'upsert_master', kind, name, isActive: true }),
    });
    const data = await res.json();
    if (!res.ok) alert(data.error || 'Gagal menambah item.');
    else {
      if (kind === 'category') setNewCatName('');
      else setNewUnitName('');
      fetchSettingsData();
    }
  };

  const handleToggleMaster = async (kind: 'category' | 'unit', item: BukuTamuMasterOption) => {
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
    if (res.ok) fetchSettingsData();
  };

  const handleDeleteMaster = async (kind: 'category' | 'unit', item: BukuTamuMasterOption) => {
    const res = await fetch('/api/layanan/buku-tamu/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_master', kind, id: item.id }),
    });
    const data = await res.json();
    if (!res.ok) alert(data.error || 'Tidak dapat menghapus item.');
    else fetchSettingsData();
  };

  const canOperateCurrent = mode === 'picket' ? permissions.canOperateToday : permissions.canOperateAll;

  return (
    <div className="space-y-5 min-w-0 max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 flex items-center gap-2">
            <BookOpenCheck className="w-6 h-6 text-emerald-600" />
            {mode === 'picket'
              ? `Buku Tamu Hari Ini (${todayDateWib || 'WIB'})`
              : 'Manajemen Buku Tamu Digital'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {mode === 'picket'
              ? 'Verifikasi kehadiran tamu, check-out, dan input tamu manual pada jadwal piket hari ini.'
              : 'Riwayat lengkap kunjungan tamu, ekspor PDF/Excel resmi, dan pengaturan jadwal layanan.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canOperateCurrent && (
            <button
              type="button"
              onClick={openManualModal}
              className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl shadow-sm"
            >
              <Plus className="w-4 h-4" />
              Tambah Tamu Manual
            </button>
          )}
          {mode === 'admin' && permissions.canViewAll && (
            <>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={exportingPdf}
                className="inline-flex items-center gap-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold px-3.5 py-2 rounded-xl"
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
                className="inline-flex items-center gap-1.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Ekspor Excel
              </button>
            </>
          )}
          <button
            type="button"
            onClick={fetchVisits}
            className="inline-flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold px-3 py-2 rounded-xl"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Muat Ulang
          </button>
        </div>
      </div>

      {toast && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 text-xs font-semibold">
          {toast}
        </div>
      )}

      {/* Tabs khusus mode admin */}
      {mode === 'admin' && permissions.canManageSettings && (
        <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
          <button
            type="button"
            onClick={() => setActiveTab('visits')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold ${
              activeTab === 'visits'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Daftar & Riwayat Tamu
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold ${
              activeTab === 'settings'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            Pengaturan & Poster QR
          </button>
        </div>
      )}

      {activeTab === 'visits' ? (
        <div className="space-y-4">
          {/* Peringatan Hari Sebelumnya (Admin / TU / Kepmad) */}
          {mode === 'admin' &&
            (prevAlerts.pendingCount > 0 || prevAlerts.unCheckedOutCount > 0) && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-900">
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
                  className="text-xs font-bold px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white"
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
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 min-w-0">
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Cari nama, kode, instansi..."
              className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <select
              value={statusFilter}
              onChange={(e) => {
                setPrevAlertsOnly(false);
                setStatusFilter(e.target.value);
              }}
              className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="ALL">Semua Status (Ekspor: Terverifikasi)</option>
              <option value="VERIFIED_ONLY">Terverifikasi Saja</option>
              <option value="MENUNGGU_VERIFIKASI">Menunggu Verifikasi</option>
              <option value="SEDANG_BERKUNJUNG">Sedang Berkunjung (Belum Check-Out)</option>
              <option value="SELESAI">Selesai</option>
              <option value="DITOLAK">Ditolak</option>
            </select>
            {mode === 'admin' && (
              <>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setPrevAlertsOnly(false);
                    setDateFrom(e.target.value);
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  title="Dari Tanggal"
                />
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setPrevAlertsOnly(false);
                    setDateTo(e.target.value);
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  title="Sampai Tanggal"
                />
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Semua Kategori Tamu</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={unitFilter}
                  onChange={(e) => setUnitFilter(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Semua Unit Tujuan</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {error}
            </div>
          )}

          {/* Table */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            {loading ? (
              <div className="p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Memuat data Buku Tamu...
              </div>
            ) : visits.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Belum ada data kunjungan sesuai filter saat ini.
              </div>
            ) : (
              <div className="overflow-x-auto">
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
                    {visits.map((v) => {
                      const canEditThis =
                        canOperateCurrent &&
                        (v.status !== 'SELESAI' || permissions.canOperateAll);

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
                            <p className="text-slate-600 mt-0.5 whitespace-pre-line">{v.purpose}</p>
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap space-y-1">
                            <span
                              className={`inline-flex px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                v.status === 'SEDANG_BERKUNJUNG'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : v.status === 'SELESAI'
                                    ? 'bg-sky-100 text-sky-800'
                                    : v.status === 'DITOLAK'
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {v.status === 'MENUNGGU_VERIFIKASI'
                                ? 'Menunggu Verifikasi'
                                : v.status === 'SEDANG_BERKUNJUNG'
                                  ? 'Belum Check-Out'
                                  : v.status === 'SELESAI'
                                    ? 'Selesai'
                                    : 'Ditolak'}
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
                                    onClick={() => handleDeleteFeedback(v)}
                                    disabled={busyId === v.id}
                                    className="text-[10px] font-semibold text-rose-600 hover:underline"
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
                                  onClick={() => setSignatureModalVisit(v)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium"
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
                                    onClick={() => handleQuickAction(v, 'verify')}
                                    disabled={busyId === v.id}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    Verifikasi
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRejectingVisit(v);
                                      setRejectionReason('');
                                    }}
                                    disabled={busyId === v.id}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-semibold"
                                  >
                                    <XCircle className="w-3 h-3" />
                                    Tolak
                                  </button>
                                </>
                              )}

                              {canOperateCurrent && v.status === 'SEDANG_BERKUNJUNG' && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickAction(v, 'checkout')}
                                  disabled={busyId === v.id}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold"
                                >
                                  <LogOut className="w-3 h-3" />
                                  Check-Out
                                </button>
                              )}

                              {canOperateCurrent && v.status === 'DITOLAK' && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickAction(v, 'restore')}
                                  disabled={busyId === v.id}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-semibold"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Pulihkan
                                </button>
                              )}

                              {canEditThis && (
                                <button
                                  type="button"
                                  onClick={() => openEditModal(v)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px]"
                                  title="Edit Data"
                                >
                                  <Edit3 className="w-3 h-3" />
                                </button>
                              )}

                              {permissions.canDeletePermanent && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteVisit(v)}
                                  disabled={busyId === v.id}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px]"
                                  title="Hapus Permanen (Admin)"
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
            )}
          </div>
        </div>
      ) : (
        /* TAB PENGATURAN & POSTER QR */
        <div className="space-y-6">
          {/* Poster QR Siap Cetak */}
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <QrCode className="w-5 h-5" />
              </div>
              <div>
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
              onClick={handleExportQrPoster}
              className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl"
            >
              <Download className="w-4 h-4" />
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
                    <label className="flex items-center gap-2 font-semibold text-slate-800 min-w-[84px]">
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
                  value={serviceInfoDraft}
                  onChange={(e) => setServiceInfoDraft(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Tata Tertib Tamu (Tampil di Halaman Publik)
                </label>
                <textarea
                  rows={4}
                  value={guestRulesDraft}
                  onChange={(e) => setGuestRulesDraft(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>

            {permissions.canTogglePublicFeedback && (
              <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-3">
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
              onClick={handleSaveGeneralSettings}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-5 py-2.5 rounded-xl"
            >
              Simpan Pengaturan Umum
            </button>
          </div>

          {/* Tanggal / Rentang Tanggal Tutup */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">
              Tanggal / Rentang Tanggal Tutup Layanan Khusus (Libur / Cuti Bersama)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <input
                type="date"
                value={newClosedStart}
                onChange={(e) => setNewClosedStart(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
                placeholder="Tanggal Mulai"
              />
              <input
                type="date"
                value={newClosedEnd}
                onChange={(e) => setNewClosedEnd(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
                placeholder="Tanggal Selesai (opsional)"
              />
              <input
                type="text"
                value={newClosedReason}
                onChange={(e) => setNewClosedReason(e.target.value)}
                placeholder="Keterangan (misal: Libur Semester)"
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={handleAddClosedDate}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2 rounded-xl"
              >
                + Tambah Tanggal Tutup
              </button>
            </div>
            {closedDates.length > 0 && (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {closedDates.map((cd) => (
                  <div key={cd.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-bold text-slate-800">
                        {cd.start_date === cd.end_date
                          ? cd.start_date
                          : `${cd.start_date} s.d. ${cd.end_date}`}
                      </span>{' '}
                      — <span className="text-slate-600">{cd.reason}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteClosedDate(cd.id)}
                      className="text-rose-600 hover:underline font-semibold"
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
            <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Master Kategori Tamu</h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Tambah kategori baru..."
                  className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() => handleAddMaster('category')}
                  className="bg-emerald-600 text-white text-xs font-bold px-3.5 py-2 rounded-xl"
                >
                  Tambah
                </button>
              </div>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {categories.map((c) => (
                  <div key={c.id} className="px-3 py-2 flex items-center justify-between text-xs">
                    <div>
                      <span className={c.is_active ? 'font-semibold text-slate-800' : 'line-through text-slate-400'}>
                        {c.name}
                      </span>
                      <span className="ml-2 text-[10px] text-slate-400">
                        ({c.usage_count || 0}x dipakai)
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleMaster('category', c)}
                        className="text-[11px] font-semibold text-sky-700 hover:underline"
                      >
                        {c.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                      {(c.usage_count || 0) === 0 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteMaster('category', c)}
                          className="text-[11px] font-semibold text-rose-600 hover:underline"
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Unit Tujuan */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Master Unit Tujuan</h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newUnitName}
                  onChange={(e) => setNewUnitName(e.target.value)}
                  placeholder="Tambah unit tujuan baru..."
                  className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() => handleAddMaster('unit')}
                  className="bg-emerald-600 text-white text-xs font-bold px-3.5 py-2 rounded-xl"
                >
                  Tambah
                </button>
              </div>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {units.map((u) => (
                  <div key={u.id} className="px-3 py-2 flex items-center justify-between text-xs">
                    <div>
                      <span className={u.is_active ? 'font-semibold text-slate-800' : 'line-through text-slate-400'}>
                        {u.name}
                      </span>
                      <span className="ml-2 text-[10px] text-slate-400">
                        ({u.usage_count || 0}x dipakai)
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleMaster('unit', u)}
                        className="text-[11px] font-semibold text-sky-700 hover:underline"
                      >
                        {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                      {(u.usage_count || 0) === 0 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteMaster('unit', u)}
                          className="text-[11px] font-semibold text-rose-600 hover:underline"
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL TAMBAH MANUAL / EDIT */}
      {showManualModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                {editingVisit
                  ? `Edit Kunjungan (${editingVisit.visit_code})`
                  : 'Tambah Tamu Manual (Langsung Terverifikasi)'}
              </h2>
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveManualOrEdit} className="space-y-4 text-xs">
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
                    <option value="ROMBONGAN">Rombongan (2–25 Orang)</option>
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
                    value={fGuestName}
                    onChange={(e) => setFGuestName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Asal Instansi / Alamat *</label>
                  <input
                    required
                    value={fInstitution}
                    onChange={(e) => setFInstitution(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">No. HP / WA</label>
                  <input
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
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800">
                      Anggota Rombongan (Total: {1 + fMembers.length}/{BUKU_TAMU_MAX_TOTAL_GUESTS})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        1 + fMembers.length < BUKU_TAMU_MAX_TOTAL_GUESTS &&
                        setFMembers((prev) => [...prev, emptyMember()])
                      }
                      className="text-emerald-700 font-bold"
                    >
                      + Anggota
                    </button>
                  </div>
                  {fMembers.map((m, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-white p-2.5 rounded-lg border border-slate-200">
                      <input
                        required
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
                                  ? { ...x, same_institution_as_leader: e.target.value === 'same' }
                                  : x
                              )
                            )
                          }
                          className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                        >
                          <option value="same">Instansi sama</option>
                          <option value="diff">Instansi berbeda</option>
                        </select>
                        {fMembers.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setFMembers((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-rose-600 px-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {!m.same_institution_as_leader && (
                        <input
                          required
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
                <label className="font-semibold text-slate-700">Keperluan *</label>
                <textarea
                  required
                  rows={2}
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
                  label="Tanda Tangan Digital"
                  helperText="Opsional pada input manual oleh petugas (boleh dikosongkan bila tamu sedang terburu-buru)."
                />
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowManualModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-semibold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-5 py-2 rounded-xl"
                >
                  {savingForm && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Simpan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL TOLAK */}
      {rejectingVisit && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitReject}
            className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-bold text-slate-900">
              Tolak Kunjungan ({rejectingVisit.visit_code})
            </h3>
            <p className="text-xs text-slate-600">
              Tuliskan alasan penolakan untuk tamu <strong>{rejectingVisit.guest_name}</strong>:
            </p>
            <textarea
              required
              rows={3}
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="Contoh: Tamu tidak hadir secara fisik di meja piket / input tidak valid."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectingVisit(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyId === rejectingVisit.id}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
              >
                Tolak Kunjungan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL LIHAT TTD PRIVAT */}
      {signatureModalVisit && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Tanda Tangan — {signatureModalVisit.guest_name}
                </h3>
                <p className="text-[11px] text-slate-500">{signatureModalVisit.visit_code}</p>
              </div>
              <button
                type="button"
                onClick={() => setSignatureModalVisit(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/layanan/buku-tamu/ttd/${encodeURIComponent(signatureModalVisit.id)}`}
                alt={`Tanda tangan ${signatureModalVisit.guest_name}`}
                className="max-h-56 w-auto object-contain bg-white rounded-xl border border-slate-200"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
