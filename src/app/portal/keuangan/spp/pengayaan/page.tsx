'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { usePathname } from 'next/navigation';
import {
  AlertTriangle,
  Award,
  Bell,
  Building2,
  CheckCircle2,
  HeartHandshake,
  Layers,
  Loader2,
  PiggyBank,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { INDONESIAN_MONTHS } from '@/lib/domain/finance-terminology';
import { formatRupiah, getCurrentWibYear } from '@/components/portal/keuangan/kas-rkas/types';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  EmptyState,
  ErrorState,
  FormFieldFeedback,
  LoadingState,
  NoSearchResultState,
  PermissionDeniedState,
  SessionExpiredModal,
} from '@/components/ui/state-views';
import type { EwsFinanceStudentRisk, FinancePaymentChannel } from '@/lib/domain/spp-enrichment';

type PengayaanTab = 'BEASISWA' | 'BATCH' | 'TABUNGAN' | 'DISPENSASI' | 'EWS' | 'KANAL';

interface SchemeRow {
  id: string;
  name: string;
  scheme_type: string;
  discount_type: 'PERCENT' | 'FIXED';
  discount_value: number;
  applies_to_categories: string[];
  is_public_visible: boolean;
  is_active: boolean;
}

interface StudentScholarshipRow {
  id: string;
  student_id: string;
  scheme_id: string;
  valid_from: string;
  valid_until: string | null;
  status: string;
  notes: string | null;
  student?: { id: string; full_name: string; nis: string | null } | null;
  scheme?: { id: string; name: string; discount_type: string; discount_value: number } | null;
}

interface DispensationRow {
  id: string;
  bill_id: string;
  request_type: string;
  requested_due_date: string | null;
  proposed_installment_count: number | null;
  reason: string;
  status: 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK';
  reviewer_notes: string | null;
  created_at: string;
  student?: { id: string; full_name: string; nis: string | null } | null;
  bill?: {
    id: string;
    amount: number;
    paid_amount: number;
    due_date: string | null;
    billing_month: number | null;
    billing_year: number | null;
    fee_type?: { name: string } | null;
  } | null;
}

interface UnpaidWithSavingsRow {
  bill_id: string;
  student_id: string;
  student_name: string;
  nis: string | null;
  fee_name: string;
  billing_month: number | null;
  billing_year: number | null;
  remaining_amount: number;
  savings_account_id: string;
  savings_account_number: string;
  savings_balance: number;
}

interface FeeTypeOption {
  id: string;
  name: string;
  category: string;
  default_amount: number;
}

interface ClassroomOption {
  id: string;
  name: string;
  grade_level?: string | null;
}

interface StudentOption {
  id: string;
  full_name: string;
  nis: string | null;
  classroom_name: string | null;
}

interface ConfirmModalState {
  title: string;
  description: string;
  details?: Array<{ label: string; value: string }>;
  confirmLabel: string;
  tone: 'emerald' | 'rose' | 'amber';
  onConfirm: () => Promise<void>;
}

interface ReviewDispModalState {
  row: DispensationRow;
  decision: 'DISETUJUI' | 'DITOLAK';
}

const MAX_AMOUNT = 999_999_999_999;

const INPUT_CLS =
  'w-full min-w-0 min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-50';

function parseIntegerInRange(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < min || num > max) return null;
  return num;
}

function parseNonNegativeNumber(raw: string, max = MAX_AMOUNT): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > max) return null;
  return num;
}

function isSafeChannelUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/');
}

async function safeParseJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export default function SppPengayaanPage() {
  const pathname = usePathname();
  const { user, roles, loading: sessionLoading } = usePortalSession();

  const [tab, setTab] = useState<PengayaanTab>('BEASISWA');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [apiForbidden, setApiForbidden] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [unauthDismissed, setUnauthDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [perms, setPerms] = useState({
    isSppView: false,
    isSppManage: false,
    canReviewDispensation: false,
    canPayFromSavings: false,
    isEwsViewer: false,
  });
  const [schemes, setSchemes] = useState<SchemeRow[]>([]);
  const [studentScholarships, setStudentScholarships] = useState<StudentScholarshipRow[]>([]);
  const [dispensations, setDispensations] = useState<DispensationRow[]>([]);
  const [channels, setChannels] = useState<FinancePaymentChannel[]>([]);
  const [feeTypes, setFeeTypes] = useState<FeeTypeOption[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomOption[]>([]);
  const [activeStudents, setActiveStudents] = useState<StudentOption[]>([]);
  const [unpaidWithSavings, setUnpaidWithSavings] = useState<UnpaidWithSavingsRow[]>([]);
  const [agingSummary, setAgingSummary] = useState({
    belumJatuhTempo: { count: 0, amount: 0 },
    lewat1_30: { count: 0, amount: 0 },
    lewat31_90: { count: 0, amount: 0 },
    lewat90Plus: { count: 0, amount: 0 },
  });
  const [ewsStudents, setEwsStudents] = useState<EwsFinanceStudentRisk[]>([]);

  // Search & filter per tab
  const [scholarshipSearch, setScholarshipSearch] = useState('');
  const [savingsSearch, setSavingsSearch] = useState('');
  const [dispStatusFilter, setDispStatusFilter] = useState<'ALL' | 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK'>('ALL');
  const [ewsSearch, setEwsSearch] = useState('');

  // Form States (string-based untuk angka agar tidak terjebak Number('') === 0)
  const [schemeForm, setSchemeForm] = useState({
    name: '',
    scheme_type: 'BEASISWA' as 'BEASISWA' | 'KERINGANAN' | 'PIP_KIP' | 'SUBSIDI_ORANG_TUA_ASUH',
    discount_type: 'PERCENT' as 'PERCENT' | 'FIXED',
    discount_value: '50',
    is_public_visible: true,
  });
  const [schemeErrors, setSchemeErrors] = useState<{ name?: string; discount_value?: string }>({});

  const [assignForm, setAssignForm] = useState({
    student_id: '',
    scheme_id: '',
    notes: '',
  });
  const [assignErrors, setAssignErrors] = useState<{ student_id?: string; scheme_id?: string }>({});

  const [batchForm, setBatchForm] = useState(() => ({
    fee_type_id: '',
    classroom_id: '',
    billing_year: String(getCurrentWibYear()),
    months: [new Date().getMonth() + 1] as number[],
    due_day: '10',
  }));
  const [batchErrors, setBatchErrors] = useState<{
    fee_type_id?: string;
    billing_year?: string;
    due_day?: string;
    months?: string;
  }>({});

  const [newChannel, setNewChannel] = useState({
    bank_name: '',
    account_number: '',
    account_holder: '',
    purpose: 'SEMUA' as 'SPP' | 'KOMITE' | 'SEMUA',
    qris_image_url: '',
    notes: '',
  });
  const [channelErrors, setChannelErrors] = useState<{
    bank_name?: string;
    account_number?: string;
    account_holder?: string;
    qris_image_url?: string;
  }>({});

  // Modals
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState | null>(null);
  const [reviewDispModal, setReviewDispModal] = useState<ReviewDispModalState | null>(null);
  const [reviewDispNotes, setReviewDispNotes] = useState('');

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);
  const busyRef = useRef(false);
  const confirmModalRef = useRef<HTMLDivElement>(null);
  const reviewDispModalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(confirmModalRef, Boolean(confirmModal));
  useFocusTrap(reviewDispModalRef, Boolean(reviewDispModal));

  const isUnauthenticated = !sessionLoading && !user;
  const showSessionExpiredModal = sessionExpired || (isUnauthenticated && !unauthDismissed);
  const loginHref = `/login?next=${encodeURIComponent(pathname || '/portal/keuangan/spp/pengayaan')}`;

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 5500);
  }, []);

  const handleUnauthorized = useCallback(() => {
    clearPortalSessionCache();
    setSessionExpired(true);
    setConfirmModal(null);
    setReviewDispModal(null);
    setReviewDispNotes('');
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const closeConfirmModal = useCallback(() => {
    if (busyRef.current) return;
    setConfirmModal(null);
  }, []);

  const closeReviewDispModal = useCallback(() => {
    if (busyRef.current) return;
    setReviewDispModal(null);
    setReviewDispNotes('');
  }, []);

  useEffect(() => {
    if (!confirmModal && !reviewDispModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busyRef.current) return;
      if (reviewDispModal) {
        setReviewDispModal(null);
        setReviewDispNotes('');
      } else if (confirmModal) {
        setConfirmModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmModal, reviewDispModal]);

  const loadData = useCallback(
    async (isManualRefresh = false) => {
      if (!user) {
        handleUnauthorized();
        setLoading(false);
        setRefreshing(false);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (isManualRefresh || hasLoadedOnceRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError(null);

      try {
        const res = await fetch('/api/keuangan/spp/enrichment', {
          cache: 'no-store',
          signal: controller.signal,
        });

        if (res.status === 401) {
          if (!controller.signal.aborted) handleUnauthorized();
          return;
        }
        if (res.status === 403) {
          if (!controller.signal.aborted) setApiForbidden(true);
          return;
        }

        const data = await safeParseJson(res);
        if (controller.signal.aborted) return;

        if (!res.ok) {
          setLoadError(
            typeof data.error === 'string'
              ? data.error
              : 'Gagal memuat data pengayaan SPP & Iuran Komite.'
          );
          return;
        }

        hasLoadedOnceRef.current = true;
        setApiForbidden(false);

        if (data.permissions && typeof data.permissions === 'object') {
          const nextPerms = data.permissions as typeof perms;
          setPerms(nextPerms);
          setTab((currentTab) => {
            const isCurrentAllowed =
              (currentTab === 'BEASISWA' && nextPerms.isSppView) ||
              (currentTab === 'BATCH' && nextPerms.isSppManage) ||
              (currentTab === 'TABUNGAN' && nextPerms.canPayFromSavings) ||
              (currentTab === 'DISPENSASI' && nextPerms.isSppView) ||
              (currentTab === 'EWS' && nextPerms.isEwsViewer) ||
              (currentTab === 'KANAL' && nextPerms.isSppManage);
            if (isCurrentAllowed) return currentTab;
            if (nextPerms.isSppView) return 'BEASISWA';
            if (nextPerms.canPayFromSavings) return 'TABUNGAN';
            if (nextPerms.isEwsViewer) return 'EWS';
            return 'BEASISWA';
          });
        }

        setSchemes(Array.isArray(data.schemes) ? (data.schemes as SchemeRow[]) : []);
        setStudentScholarships(
          Array.isArray(data.studentScholarships)
            ? (data.studentScholarships as StudentScholarshipRow[])
            : []
        );
        setDispensations(
          Array.isArray(data.dispensations) ? (data.dispensations as DispensationRow[]) : []
        );
        setChannels(
          Array.isArray(data.paymentChannels) ? (data.paymentChannels as FinancePaymentChannel[]) : []
        );
        setFeeTypes(Array.isArray(data.feeTypes) ? (data.feeTypes as FeeTypeOption[]) : []);
        setClassrooms(Array.isArray(data.classrooms) ? (data.classrooms as ClassroomOption[]) : []);
        setActiveStudents(
          Array.isArray(data.activeStudents) ? (data.activeStudents as StudentOption[]) : []
        );
        setUnpaidWithSavings(
          Array.isArray(data.unpaidBillsWithSavings)
            ? (data.unpaidBillsWithSavings as UnpaidWithSavingsRow[])
            : []
        );
        if (data.agingSummary && typeof data.agingSummary === 'object') {
          setAgingSummary(data.agingSummary as typeof agingSummary);
        }
        setEwsStudents(
          Array.isArray(data.ewsStudents) ? (data.ewsStudents as EwsFinanceStudentRisk[]) : []
        );
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setLoadError('Tidak dapat terhubung ke server untuk memuat data pengayaan SPP.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, handleUnauthorized]
  );

  useEffect(() => {
    if (sessionLoading || !user) return;
    const timer = window.setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [sessionLoading, user, loadData]);

  const postAction = useCallback(
    async (
      payload: Record<string, unknown>,
      successTextOrFn: string | ((data: Record<string, unknown>) => string)
    ) => {
      if (busyRef.current) return null;
      if (!user) {
        handleUnauthorized();
        return null;
      }

      busyRef.current = true;
      setBusy(true);
      try {
        const res = await fetch('/api/keuangan/spp/enrichment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (res.status === 401) {
          handleUnauthorized();
          return null;
        }

        const data = await safeParseJson(res);
        if (res.status === 403) {
          showToast(
            typeof data.error === 'string'
              ? data.error
              : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk aksi ini.',
            'err'
          );
          return null;
        }
        if (!res.ok) {
          showToast(typeof data.error === 'string' ? data.error : 'Terjadi kesalahan.', 'err');
          return null;
        }

        const msg =
          typeof successTextOrFn === 'function' ? successTextOrFn(data) : successTextOrFn;
        showToast(msg, 'ok');
        await loadData(true);
        return data;
      } catch {
        showToast('Terjadi kesalahan jaringan. Silakan coba lagi.', 'err');
        return null;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [user, handleUnauthorized, showToast, loadData]
  );

  async function handleCreateScheme(e: FormEvent) {
    e.preventDefault();
    if (!perms.isSppManage) {
      showToast('Akses ditolak. Anda tidak memiliki izin menambah skema beasiswa.', 'err');
      return;
    }

    const errors: { name?: string; discount_value?: string } = {};
    const trimmedName = schemeForm.name.trim();
    if (trimmedName.length < 2) {
      errors.name = 'Nama skema minimal 2 karakter.';
    } else if (trimmedName.length > 120) {
      errors.name = 'Nama skema maksimal 120 karakter.';
    }
    const maxVal = schemeForm.discount_type === 'PERCENT' ? 100 : MAX_AMOUNT;
    const parsedVal = parseNonNegativeNumber(schemeForm.discount_value, maxVal);
    if (parsedVal === null) {
      errors.discount_value =
        schemeForm.discount_type === 'PERCENT'
          ? 'Persentase harus antara 0% sampai 100%.'
          : 'Nominal potongan harus berupa angka minimal Rp 0.';
    }

    setSchemeErrors(errors);
    if (errors.name || errors.discount_value || parsedVal === null) {
      showToast(errors.name || errors.discount_value || 'Periksa isian skema.', 'err');
      return;
    }

    const ok = await postAction(
      {
        action: 'CREATE_SCHEME',
        name: trimmedName,
        scheme_type: schemeForm.scheme_type,
        discount_type: schemeForm.discount_type,
        discount_value: parsedVal,
        is_public_visible: schemeForm.is_public_visible,
      },
      'Skema beasiswa/keringanan berhasil ditambahkan.'
    );
    if (ok) {
      setSchemeForm((prev) => ({ ...prev, name: '' }));
      setSchemeErrors({});
    }
  }

  async function handleAssignScholarship(e: FormEvent) {
    e.preventDefault();
    if (!perms.isSppManage) {
      showToast('Akses ditolak. Anda tidak memiliki izin menetapkan beasiswa.', 'err');
      return;
    }

    const errors: { student_id?: string; scheme_id?: string } = {};
    if (!assignForm.student_id) errors.student_id = 'Pilih siswa aktif terlebih dahulu.';
    if (!assignForm.scheme_id) errors.scheme_id = 'Pilih skema beasiswa terlebih dahulu.';
    setAssignErrors(errors);
    if (errors.student_id || errors.scheme_id) {
      showToast(errors.student_id || errors.scheme_id || 'Lengkapi data penerima beasiswa.', 'err');
      return;
    }

    const ok = await postAction(
      {
        action: 'ASSIGN_SCHOLARSHIP',
        student_id: assignForm.student_id,
        scheme_id: assignForm.scheme_id,
        notes: assignForm.notes.trim() || null,
      },
      'Beasiswa/keringanan berhasil ditetapkan ke siswa.'
    );
    if (ok) {
      setAssignForm({ student_id: '', scheme_id: '', notes: '' });
      setAssignErrors({});
    }
  }

  async function handleBatchGenerate(e: FormEvent) {
    e.preventDefault();
    if (!perms.isSppManage) {
      showToast('Akses ditolak. Anda tidak memiliki izin menerbitkan tagihan massal.', 'err');
      return;
    }

    const errors: typeof batchErrors = {};
    if (!batchForm.fee_type_id) errors.fee_type_id = 'Pilih jenis biaya terlebih dahulu.';
    const parsedYear = parseIntegerInRange(batchForm.billing_year, 2020, 2100);
    if (parsedYear === null) errors.billing_year = 'Tahun harus antara 2020–2100.';
    const parsedDueDay = parseIntegerInRange(batchForm.due_day, 1, 28);
    if (parsedDueDay === null) errors.due_day = 'Tanggal jatuh tempo harus 1–28.';
    if (batchForm.months.length === 0) errors.months = 'Pilih minimal 1 bulan tagihan.';

    setBatchErrors(errors);
    const firstErr = errors.fee_type_id || errors.billing_year || errors.due_day || errors.months;
    if (firstErr || parsedYear === null || parsedDueDay === null) {
      showToast(firstErr || 'Periksa kembali parameter tagihan massal.', 'err');
      return;
    }

    await postAction(
      {
        action: 'BATCH_GENERATE_BILLS',
        fee_type_id: batchForm.fee_type_id,
        classroom_id: batchForm.classroom_id || null,
        billing_year: parsedYear,
        months: batchForm.months,
        due_day: parsedDueDay,
      },
      (data) =>
        `Berhasil menerbitkan ${Number(data.createdCount || 0)} tagihan (dilewati ${Number(
          data.skippedCount || 0
        )}, bebas 100%: ${Number(data.freeCount || 0)}, total subsidi silang: ${formatRupiah(
          Number(data.totalSubsidy || 0)
        )}).`
    );
  }

  async function handleSaveChannel(e: FormEvent) {
    e.preventDefault();
    if (!perms.isSppManage) {
      showToast('Akses ditolak. Anda tidak memiliki izin mengubah kanal pembayaran.', 'err');
      return;
    }

    const errors: typeof channelErrors = {};
    const bankName = newChannel.bank_name.trim();
    const accNo = newChannel.account_number.trim();
    const accHolder = newChannel.account_holder.trim();
    const qrisUrl = newChannel.qris_image_url.trim();

    if (bankName.length < 2) errors.bank_name = 'Nama bank minimal 2 karakter.';
    if (accNo.length < 4) errors.account_number = 'Nomor rekening minimal 4 karakter.';
    if (accHolder.length < 2) errors.account_holder = 'Atas nama rekening minimal 2 karakter.';
    if (qrisUrl && !isSafeChannelUrl(qrisUrl)) {
      errors.qris_image_url = 'URL QRIS harus diawali https://, http://, atau /.';
    }

    setChannelErrors(errors);
    const firstErr =
      errors.bank_name || errors.account_number || errors.account_holder || errors.qris_image_url;
    if (firstErr) {
      showToast(firstErr, 'err');
      return;
    }

    const nextChannels: FinancePaymentChannel[] = [
      ...channels,
      {
        id: `ch-${Date.now()}`,
        bank_name: bankName,
        account_number: accNo,
        account_holder: accHolder,
        purpose: newChannel.purpose,
        qris_image_url: qrisUrl || null,
        notes: newChannel.notes.trim() || null,
      },
    ];
    const ok = await postAction(
      { action: 'SAVE_PAYMENT_CHANNELS', channels: nextChannels },
      'Kanal pembayaran resmi (khusus Portal Personal) berhasil disimpan.'
    );
    if (ok) {
      setNewChannel({
        bank_name: '',
        account_number: '',
        account_holder: '',
        purpose: 'SEMUA',
        qris_image_url: '',
        notes: '',
      });
      setChannelErrors({});
    }
  }

  // Filtered datasets
  const filteredScholarships = useMemo(() => {
    const q = scholarshipSearch.trim().toLowerCase();
    if (!q) return studentScholarships;
    return studentScholarships.filter(
      (r) =>
        (r.student?.full_name || '').toLowerCase().includes(q) ||
        (r.student?.nis || '').toLowerCase().includes(q) ||
        (r.scheme?.name || '').toLowerCase().includes(q) ||
        (r.notes || '').toLowerCase().includes(q)
    );
  }, [studentScholarships, scholarshipSearch]);

  const filteredSavingsBills = useMemo(() => {
    const q = savingsSearch.trim().toLowerCase();
    if (!q) return unpaidWithSavings;
    return unpaidWithSavings.filter(
      (r) =>
        r.student_name.toLowerCase().includes(q) ||
        (r.nis || '').toLowerCase().includes(q) ||
        r.savings_account_number.toLowerCase().includes(q) ||
        r.fee_name.toLowerCase().includes(q)
    );
  }, [unpaidWithSavings, savingsSearch]);

  const filteredDispensations = useMemo(() => {
    if (dispStatusFilter === 'ALL') return dispensations;
    return dispensations.filter((d) => d.status === dispStatusFilter);
  }, [dispensations, dispStatusFilter]);

  const filteredEwsStudents = useMemo(() => {
    const q = ewsSearch.trim().toLowerCase();
    if (!q) return ewsStudents;
    return ewsStudents.filter(
      (s) =>
        s.studentName.toLowerCase().includes(q) ||
        (s.nis || '').toLowerCase().includes(q) ||
        (s.classroomName || '').toLowerCase().includes(q)
    );
  }, [ewsStudents, ewsSearch]);

  const pendingDispCount = useMemo(
    () => dispensations.filter((d) => d.status === 'MENUNGGU').length,
    [dispensations]
  );

  if (sessionLoading || (loading && !isUnauthenticated && !sessionExpired && !apiForbidden)) {
    return (
      <div className="max-w-7xl mx-auto">
        <LoadingState
          title="Memuat Pengayaan SPP & Iuran Komite..."
          description="Menyiapkan skema beasiswa, batch billing, tabungan, dispensasi, dan EWS keuangan."
        />
      </div>
    );
  }

  if (apiForbidden) {
    return <PermissionDeniedState currentRoles={roles} />;
  }

  const visibleTabs = (
    [
      { id: 'BEASISWA' as const, label: 'Beasiswa & Keringanan', icon: Award, show: perms.isSppView },
      { id: 'BATCH' as const, label: 'Batch Billing Massal', icon: Layers, show: perms.isSppManage },
      {
        id: 'TABUNGAN' as const,
        label: `Bayar dari Tabungan (${unpaidWithSavings.length})`,
        icon: PiggyBank,
        show: perms.canPayFromSavings,
      },
      {
        id: 'DISPENSASI' as const,
        label: `Dispensasi & Reminder (${pendingDispCount})`,
        icon: HeartHandshake,
        show: perms.isSppView,
      },
      {
        id: 'EWS' as const,
        label: `Aging & EWS Humanis (${ewsStudents.length})`,
        icon: ShieldAlert,
        show: perms.isEwsViewer,
      },
      {
        id: 'KANAL' as const,
        label: 'Kanal Bayar (Portal Personal)',
        icon: Building2,
        show: perms.isSppManage,
      },
    ] as const
  ).filter((t) => t.show);

  return (
    <div className="max-w-7xl mx-auto space-y-5 sm:space-y-6 min-w-0">
      {toast && (
        <div
          role={toast.type === 'ok' ? 'status' : 'alert'}
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] p-3.5 sm:p-4 rounded-2xl border text-xs font-medium flex items-start justify-between gap-3 shadow-xl backdrop-blur-md transition-all ${
            toast.type === 'ok'
              ? 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
              : 'bg-rose-50/95 border-rose-200 text-rose-950'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <span className="break-words">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="p-1 rounded-md hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="glass-card rounded-3xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
            <Award className="w-3.5 h-3.5" />
            Pengayaan SPP &amp; Iuran Komite
          </span>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1.5 tracking-tight">
            Beasiswa Stackable, Batch Billing, Dispensasi &amp; EWS Humanis
          </h1>
          <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
            Kelola subsidi silang berurutan (Kelompok Saudara + Beasiswa), penerbitan massal,
            bayar SPP dari saldo tabungan, dispensasi orang tua, hingga pemantauan EWS bagi BK/Wali Kelas.
          </p>
        </div>
        <button
          type="button"
          disabled={refreshing}
          aria-busy={refreshing || undefined}
          onClick={() => void loadData(true)}
          className="min-h-[40px] sm:min-h-[36px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 self-start lg:self-center shrink-0 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      {loadError && (
        <ErrorState
          compact
          title="Gagal Memuat Data Pengayaan SPP"
          message={loadError}
          onRetry={() => void loadData(true)}
          retrying={refreshing}
        />
      )}

      {/* Navigasi Tab */}
      {visibleTabs.length > 0 && (
        <div
          role="tablist"
          aria-label="Tab pengayaan SPP"
          className="glass-card rounded-2xl p-2.5 sm:p-3 flex flex-wrap gap-1.5"
        >
          {visibleTabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                  active
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* TAB 1: BEASISWA & KERINGANAN */}
      {tab === 'BEASISWA' && perms.isSppView && (
        <div className="space-y-5 min-w-0">
          {perms.isSppManage && (
            <div className="grid lg:grid-cols-2 gap-5 min-w-0">
              <form
                onSubmit={handleCreateScheme}
                noValidate
                className="glass-card rounded-2xl p-5 space-y-3.5 min-w-0"
              >
                <h3 className="text-sm font-bold text-slate-900">
                  Tambah Skema Beasiswa / Keringanan
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="scheme-name"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Nama Skema <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="scheme-name"
                      type="text"
                      required
                      maxLength={120}
                      disabled={busy}
                      aria-invalid={Boolean(schemeErrors.name) || undefined}
                      aria-describedby={schemeErrors.name ? 'scheme-name-error' : undefined}
                      value={schemeForm.name}
                      onChange={(e) => {
                        setSchemeForm({ ...schemeForm, name: e.target.value });
                        if (schemeErrors.name) setSchemeErrors((p) => ({ ...p, name: undefined }));
                      }}
                      placeholder="Contoh: Beasiswa Yatim / Keringanan Dhuafa / PIP"
                      className={INPUT_CLS}
                    />
                    <FormFieldFeedback id="scheme-name-error" error={schemeErrors.name} />
                  </div>
                  <div>
                    <label
                      htmlFor="scheme-type"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Jenis
                    </label>
                    <select
                      id="scheme-type"
                      disabled={busy}
                      value={schemeForm.scheme_type}
                      onChange={(e) =>
                        setSchemeForm({
                          ...schemeForm,
                          scheme_type: e.target.value as typeof schemeForm.scheme_type,
                        })
                      }
                      className={INPUT_CLS}
                    >
                      <option value="BEASISWA">Beasiswa Prestasi</option>
                      <option value="KERINGANAN">Keringanan Yatim/Dhuafa</option>
                      <option value="PIP_KIP">PIP / KIP</option>
                      <option value="SUBSIDI_ORANG_TUA_ASUH">Subsidi Orang Tua Asuh</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="scheme-discount-type"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Tipe Potongan
                    </label>
                    <select
                      id="scheme-discount-type"
                      disabled={busy}
                      value={schemeForm.discount_type}
                      onChange={(e) => {
                        setSchemeForm({
                          ...schemeForm,
                          discount_type: e.target.value as 'PERCENT' | 'FIXED',
                        });
                        setSchemeErrors((p) => ({ ...p, discount_value: undefined }));
                      }}
                      className={INPUT_CLS}
                    >
                      <option value="PERCENT">Persentase (%)</option>
                      <option value="FIXED">Nominal Tetap (Rp)</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="scheme-discount-value"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Nilai Potongan ({schemeForm.discount_type === 'PERCENT' ? '%' : 'Rp'}){' '}
                      <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="scheme-discount-value"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={schemeForm.discount_type === 'PERCENT' ? 100 : MAX_AMOUNT}
                      step="any"
                      required
                      disabled={busy}
                      aria-invalid={Boolean(schemeErrors.discount_value) || undefined}
                      aria-describedby={
                        schemeErrors.discount_value ? 'scheme-discount-error' : undefined
                      }
                      value={schemeForm.discount_value}
                      onChange={(e) => {
                        setSchemeForm({ ...schemeForm, discount_value: e.target.value });
                        if (schemeErrors.discount_value) {
                          setSchemeErrors((p) => ({ ...p, discount_value: undefined }));
                        }
                      }}
                      className={`${INPUT_CLS} tabular-nums`}
                    />
                    <FormFieldFeedback
                      id="scheme-discount-error"
                      error={schemeErrors.discount_value}
                    />
                  </div>
                  <div className="flex items-end pb-1.5">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer min-h-[32px]">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={schemeForm.is_public_visible}
                        onChange={(e) =>
                          setSchemeForm({ ...schemeForm, is_public_visible: e.target.checked })
                        }
                        className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      Tampilkan di /transparansi
                    </label>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  aria-busy={busy || undefined}
                  className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 transition"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Simpan Skema
                </button>
              </form>

              <form
                onSubmit={handleAssignScholarship}
                noValidate
                className="glass-card rounded-2xl p-5 space-y-3.5 min-w-0"
              >
                <h3 className="text-sm font-bold text-slate-900">
                  Tetapkan Penerima Beasiswa (Stackable dengan Kelompok Saudara)
                </h3>
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="assign-student"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Pilih Siswa Aktif <span className="text-rose-500">*</span>
                    </label>
                    <select
                      id="assign-student"
                      required
                      disabled={busy}
                      aria-invalid={Boolean(assignErrors.student_id) || undefined}
                      value={assignForm.student_id}
                      onChange={(e) => {
                        setAssignForm({ ...assignForm, student_id: e.target.value });
                        if (assignErrors.student_id) {
                          setAssignErrors((p) => ({ ...p, student_id: undefined }));
                        }
                      }}
                      className={INPUT_CLS}
                    >
                      <option value="">-- Pilih Siswa --</option>
                      {activeStudents.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.full_name} {s.nis ? `(${s.nis})` : ''}{' '}
                          {s.classroom_name ? `• ${s.classroom_name}` : ''}
                        </option>
                      ))}
                    </select>
                    <FormFieldFeedback error={assignErrors.student_id} />
                  </div>
                  <div>
                    <label
                      htmlFor="assign-scheme"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Pilih Skema Beasiswa / Keringanan <span className="text-rose-500">*</span>
                    </label>
                    <select
                      id="assign-scheme"
                      required
                      disabled={busy}
                      aria-invalid={Boolean(assignErrors.scheme_id) || undefined}
                      value={assignForm.scheme_id}
                      onChange={(e) => {
                        setAssignForm({ ...assignForm, scheme_id: e.target.value });
                        if (assignErrors.scheme_id) {
                          setAssignErrors((p) => ({ ...p, scheme_id: undefined }));
                        }
                      }}
                      className={INPUT_CLS}
                    >
                      <option value="">-- Pilih Skema --</option>
                      {schemes
                        .filter((sc) => sc.is_active)
                        .map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name} (
                            {sc.discount_type === 'PERCENT'
                              ? `${sc.discount_value}%`
                              : formatRupiah(sc.discount_value)}
                            )
                          </option>
                        ))}
                    </select>
                    <FormFieldFeedback error={assignErrors.scheme_id} />
                  </div>
                  <div>
                    <label
                      htmlFor="assign-notes"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Catatan / Dasar SK (Opsional)
                    </label>
                    <input
                      id="assign-notes"
                      type="text"
                      maxLength={500}
                      disabled={busy}
                      value={assignForm.notes}
                      onChange={(e) => setAssignForm({ ...assignForm, notes: e.target.value })}
                      placeholder="Mis. SK Kepala No. 12/2026"
                      className={INPUT_CLS}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  aria-busy={busy || undefined}
                  className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 transition"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  Tetapkan ke Siswa
                </button>
              </form>
            </div>
          )}

          {schemes.length > 0 && (
            <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-2.5 min-w-0">
              <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                Skema Beasiswa &amp; Keringanan Terdaftar ({schemes.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                {schemes.map((sc) => (
                  <div
                    key={sc.id}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200/90 text-xs"
                  >
                    <span className="font-bold text-slate-900">{sc.name}</span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold text-[10px] tabular-nums">
                      {sc.discount_type === 'PERCENT'
                        ? `${sc.discount_value}%`
                        : formatRupiah(sc.discount_value)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="glass-card rounded-2xl p-5 space-y-3 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Daftar Siswa Penerima Beasiswa / Keringanan ({filteredScholarships.length})
              </h3>
              {studentScholarships.length > 0 && (
                <div className="relative w-full sm:w-64 shrink-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={scholarshipSearch}
                    onChange={(e) => setScholarshipSearch(e.target.value)}
                    placeholder="Cari siswa, NIS, atau skema..."
                    aria-label="Cari penerima beasiswa"
                    className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                  {scholarshipSearch && (
                    <button
                      type="button"
                      onClick={() => setScholarshipSearch('')}
                      aria-label="Hapus pencarian beasiswa"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {filteredScholarships.length === 0 ? (
              studentScholarships.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Award className="w-5 h-5" />}
                  title="Belum Ada Penerima Beasiswa"
                  description="Tetapkan skema beasiswa atau keringanan kepada siswa aktif melalui formulir di atas."
                />
              ) : (
                <NoSearchResultState
                  compact
                  query={scholarshipSearch}
                  onReset={() => setScholarshipSearch('')}
                />
              )
            ) : (
              <div className="overflow-x-auto -mx-2 px-2">
                <table className="w-full min-w-[540px] text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2 pr-3">Siswa</th>
                      <th className="py-2 pr-3">Skema &amp; Potongan</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredScholarships.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2.5 pr-3 font-semibold text-slate-900">
                          {row.student?.full_name || '-'}
                          {row.student?.nis ? (
                            <span className="text-slate-500 font-normal ml-1">({row.student.nis})</span>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="font-bold text-emerald-700">{row.scheme?.name || '-'}</span>
                          {row.notes && <p className="text-[10px] text-slate-500">{row.notes}</p>}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              row.status === 'AKTIF'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          {row.status === 'AKTIF' && perms.isSppManage && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setConfirmModal({
                                  title: 'Cabut Beasiswa Siswa?',
                                  description: `Beasiswa "${row.scheme?.name || '-'}" milik ${row.student?.full_name || 'siswa ini'} akan dicabut dan tidak lagi berlaku pada tagihan berikutnya.`,
                                  confirmLabel: 'Ya, Cabut Beasiswa',
                                  tone: 'rose',
                                  onConfirm: async () => {
                                    const ok = await postAction(
                                      { action: 'REVOKE_SCHOLARSHIP', id: row.id },
                                      'Beasiswa siswa berhasil dicabut.'
                                    );
                                    if (ok) setConfirmModal(null);
                                  },
                                })
                              }
                              className="min-h-[32px] px-2.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-50 text-[11px] font-bold transition"
                            >
                              Cabut
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: BATCH BILLING MASSAL */}
      {tab === 'BATCH' && perms.isSppManage && (
        <form
          onSubmit={handleBatchGenerate}
          noValidate
          className="glass-card rounded-2xl p-5 space-y-4 min-w-0"
        >
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Terbitkan Tagihan Massal (Idempoten + Auto Potongan Saudara &amp; Beasiswa Stackable)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Tagihan yang sudah pernah diterbitkan pada bulan &amp; tahun sama akan dilewati otomatis.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label
                htmlFor="batch-fee-type"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Jenis Biaya <span className="text-rose-500">*</span>
              </label>
              <select
                id="batch-fee-type"
                required
                disabled={busy}
                aria-invalid={Boolean(batchErrors.fee_type_id) || undefined}
                value={batchForm.fee_type_id}
                onChange={(e) => {
                  setBatchForm({ ...batchForm, fee_type_id: e.target.value });
                  if (batchErrors.fee_type_id) {
                    setBatchErrors((p) => ({ ...p, fee_type_id: undefined }));
                  }
                }}
                className={INPUT_CLS}
              >
                <option value="">-- Pilih Jenis Biaya --</option>
                {feeTypes.map((ft) => (
                  <option key={ft.id} value={ft.id}>
                    {ft.name} ({formatRupiah(ft.default_amount)})
                  </option>
                ))}
              </select>
              <FormFieldFeedback error={batchErrors.fee_type_id} />
            </div>
            <div>
              <label
                htmlFor="batch-classroom"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Target Rombel (Kosong = Semua Siswa)
              </label>
              <select
                id="batch-classroom"
                disabled={busy}
                value={batchForm.classroom_id}
                onChange={(e) => setBatchForm({ ...batchForm, classroom_id: e.target.value })}
                className={INPUT_CLS}
              >
                <option value="">Semua Siswa Aktif</option>
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="batch-year"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Tahun Tagihan <span className="text-rose-500">*</span>
              </label>
              <input
                id="batch-year"
                type="number"
                inputMode="numeric"
                min={2020}
                max={2100}
                step={1}
                disabled={busy}
                aria-invalid={Boolean(batchErrors.billing_year) || undefined}
                value={batchForm.billing_year}
                onChange={(e) => {
                  setBatchForm({ ...batchForm, billing_year: e.target.value });
                  if (batchErrors.billing_year) {
                    setBatchErrors((p) => ({ ...p, billing_year: undefined }));
                  }
                }}
                className={`${INPUT_CLS} tabular-nums`}
              />
              <FormFieldFeedback error={batchErrors.billing_year} />
            </div>
            <div>
              <label
                htmlFor="batch-due-day"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Tanggal Jatuh Tempo (1–28) <span className="text-rose-500">*</span>
              </label>
              <input
                id="batch-due-day"
                type="number"
                inputMode="numeric"
                min={1}
                max={28}
                step={1}
                disabled={busy}
                aria-invalid={Boolean(batchErrors.due_day) || undefined}
                value={batchForm.due_day}
                onChange={(e) => {
                  setBatchForm({ ...batchForm, due_day: e.target.value });
                  if (batchErrors.due_day) setBatchErrors((p) => ({ ...p, due_day: undefined }));
                }}
                className={`${INPUT_CLS} tabular-nums`}
              />
              <FormFieldFeedback error={batchErrors.due_day} />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="block text-[11px] font-semibold text-slate-700">
                Pilih Bulan Tagihan ({batchForm.months.length} bulan dipilih)
              </span>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setBatchForm((p) => ({ ...p, months: [7, 8, 9, 10, 11, 12] }));
                    setBatchErrors((p) => ({ ...p, months: undefined }));
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition"
                >
                  Sem. Ganjil (Jul–Des)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setBatchForm((p) => ({ ...p, months: [1, 2, 3, 4, 5, 6] }));
                    setBatchErrors((p) => ({ ...p, months: undefined }));
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition"
                >
                  Sem. Genap (Jan–Jun)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setBatchForm((p) => ({
                      ...p,
                      months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
                    }));
                    setBatchErrors((p) => ({ ...p, months: undefined }));
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition"
                >
                  12 Bulan
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {INDONESIAN_MONTHS.map((mName, idx) => {
                const mNum = idx + 1;
                const active = batchForm.months.includes(mNum);
                return (
                  <button
                    key={mName}
                    type="button"
                    disabled={busy}
                    aria-pressed={active}
                    onClick={() => {
                      setBatchForm((prev) => ({
                        ...prev,
                        months: active
                          ? prev.months.filter((x) => x !== mNum)
                          : [...prev.months, mNum].sort((a, b) => a - b),
                      }));
                      setBatchErrors((p) => ({ ...p, months: undefined }));
                    }}
                    className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                      active
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {mName}
                  </button>
                );
              })}
            </div>
            <FormFieldFeedback error={batchErrors.months} />
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="submit"
              disabled={busy || !batchForm.fee_type_id || batchForm.months.length === 0}
              aria-busy={busy || undefined}
              className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center justify-center gap-2 disabled:opacity-50 transition shadow-xs"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
              {busy ? 'Menerbitkan...' : 'Terbitkan Tagihan Massal Sekarang'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: BAYAR SPP DARI SALDO TABUNGAN */}
      {tab === 'TABUNGAN' && perms.canPayFromSavings && (
        <div className="glass-card rounded-2xl p-5 space-y-4 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900">
                Bayar Tagihan SPP/Komite dari Saldo Tabungan Siswa
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Memotong saldo tabungan siswa tanpa fee penarikan, melunasi tagihan, memasukkan ke
                Antrean Posting BKU, dan mengirim notifikasi real-time ke Orang Tua/Wali.
              </p>
            </div>
            {unpaidWithSavings.length > 0 && (
              <div className="relative w-full sm:w-64 shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={savingsSearch}
                  onChange={(e) => setSavingsSearch(e.target.value)}
                  placeholder="Cari siswa, NIS, atau rekening..."
                  aria-label="Cari tagihan bayar dari tabungan"
                  className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
                {savingsSearch && (
                  <button
                    type="button"
                    onClick={() => setSavingsSearch('')}
                    aria-label="Hapus pencarian tabungan"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {filteredSavingsBills.length === 0 ? (
            unpaidWithSavings.length === 0 ? (
              <EmptyState
                compact
                icon={<PiggyBank className="w-5 h-5" />}
                title="Tidak Ada Tagihan yang Dapat Dibayar dari Tabungan"
                description="Belum ada tagihan belum lunas milik siswa yang memiliki saldo tabungan aktif."
              />
            ) : (
              <NoSearchResultState
                compact
                query={savingsSearch}
                onReset={() => setSavingsSearch('')}
              />
            )
          ) : (
            <div className="overflow-x-auto -mx-2 px-2">
              <table className="w-full min-w-[600px] text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Siswa &amp; Rekening</th>
                    <th className="py-2 pr-3">Tagihan</th>
                    <th className="py-2 pr-3 text-right">Sisa Tagihan</th>
                    <th className="py-2 pr-3 text-right">Saldo Tabungan</th>
                    <th className="py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSavingsBills.map((row) => {
                    const payable = Math.min(row.remaining_amount, row.savings_balance);
                    return (
                      <tr key={row.bill_id}>
                        <td className="py-2.5 pr-3">
                          <p className="font-bold text-slate-900">{row.student_name}</p>
                          <p className="text-[10px] font-mono text-slate-500">
                            Rek: {row.savings_account_number}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3">
                          <p className="font-semibold text-slate-800">{row.fee_name}</p>
                          <p className="text-[10px] text-slate-500">
                            {row.billing_month ? `${INDONESIAN_MONTHS[row.billing_month - 1]} ` : ''}
                            {row.billing_year || ''}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-bold text-rose-700 tabular-nums">
                          {formatRupiah(row.remaining_amount)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-bold text-emerald-700 tabular-nums">
                          {formatRupiah(row.savings_balance)}
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            disabled={busy || payable <= 0}
                            onClick={() =>
                              setConfirmModal({
                                title: 'Bayar Tagihan dari Saldo Tabungan?',
                                description:
                                  'Saldo tabungan siswa akan dipotong otomatis tanpa fee penarikan, pembayaran SPP dicatat, dan notifikasi dikirim ke Orang Tua.',
                                details: [
                                  { label: 'Siswa', value: row.student_name },
                                  { label: 'Rekening', value: row.savings_account_number },
                                  { label: 'Tagihan', value: row.fee_name },
                                  { label: 'Nominal Dipotong', value: formatRupiah(payable) },
                                  {
                                    label: 'Sisa Saldo Setelah Bayar',
                                    value: formatRupiah(Math.max(0, row.savings_balance - payable)),
                                  },
                                ],
                                confirmLabel: `Ya, Potong ${formatRupiah(payable)}`,
                                tone: 'emerald',
                                onConfirm: async () => {
                                  const ok = await postAction(
                                    {
                                      action: 'PAY_BILL_FROM_SAVINGS',
                                      bill_id: row.bill_id,
                                      savings_account_id: row.savings_account_id,
                                      amount_paid: payable,
                                    },
                                    `Berhasil membayar ${formatRupiah(payable)} dari saldo tabungan ${row.student_name} & notifikasi terkirim ke Orang Tua.`
                                  );
                                  if (ok) setConfirmModal(null);
                                },
                              })
                            }
                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-[11px] font-bold hover:bg-emerald-800 disabled:opacity-50 transition"
                          >
                            Bayar {formatRupiah(payable)}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: DISPENSASI & REMINDER */}
      {tab === 'DISPENSASI' && perms.isSppView && (
        <div className="space-y-4 min-w-0">
          {perms.isSppManage && (
            <div className="glass-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900">
                  Pengingat Jatuh Tempo Santun (H-3 / H-0 / Lewat Jatuh Tempo)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Mengirim notifikasi pengingat berkala ke Portal Orang Tua secara otomatis (ter-deduplikasi per bulan).
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  setConfirmModal({
                    title: 'Kirim Pengingat Jatuh Tempo SPP?',
                    description:
                      'Sistem akan mengirimkan notifikasi pengingat jatuh tempo (H-3, H-0, dan lewat jatuh tempo) ke akun Orang Tua terkait (ter-deduplikasi per bulan).',
                    confirmLabel: 'Ya, Kirim Pengingat',
                    tone: 'amber',
                    onConfirm: async () => {
                      const ok = await postAction(
                        { action: 'SEND_DUE_REMINDERS' },
                        (data) =>
                          `Pengingat jatuh tempo selesai diproses (${Number(
                            data.sentCount || 0
                          )} notifikasi dikirim ke Orang Tua terkait).`
                      );
                      if (ok) setConfirmModal(null);
                    },
                  })
                }
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shrink-0 transition"
              >
                <Bell className="w-3.5 h-3.5" /> Kirim Pengingat Sekarang
              </button>
            </div>
          )}

          <div className="glass-card rounded-2xl p-5 space-y-3 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Permohonan Dispensasi / Cicilan Orang Tua ({filteredDispensations.length})
              </h3>
              {dispensations.length > 0 && (
                <div
                  role="group"
                  aria-label="Filter status dispensasi"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {(
                    [
                      { value: 'ALL', label: 'Semua' },
                      { value: 'MENUNGGU', label: 'Menunggu' },
                      { value: 'DISETUJUI', label: 'Disetujui' },
                      { value: 'DITOLAK', label: 'Ditolak' },
                    ] as const
                  ).map((st) => {
                    const active = dispStatusFilter === st.value;
                    return (
                      <button
                        key={st.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setDispStatusFilter(st.value)}
                        className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {filteredDispensations.length === 0 ? (
              dispensations.length === 0 ? (
                <EmptyState
                  compact
                  icon={<HeartHandshake className="w-5 h-5" />}
                  title="Belum Ada Pengajuan Dispensasi"
                  description="Permohonan penangguhan jatuh tempo, rencana cicilan, atau keringanan dari Orang Tua/Wali akan muncul di sini."
                />
              ) : (
                <NoSearchResultState
                  compact
                  title="Tidak Ada Dispensasi pada Status Ini"
                  onReset={() => setDispStatusFilter('ALL')}
                />
              )
            ) : (
              <div className="overflow-x-auto -mx-2 px-2">
                <table className="w-full min-w-[600px] text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2 pr-3">Siswa</th>
                      <th className="py-2 pr-3">Jenis &amp; Alasan</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredDispensations.map((d) => (
                      <tr key={d.id}>
                        <td className="py-2.5 pr-3 font-bold text-slate-900">
                          {d.student?.full_name || '-'}
                          {d.student?.nis ? (
                            <span className="block text-[10px] font-normal text-slate-400">
                              NIS: {d.student.nis}
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                            {d.request_type.replace(/_/g, ' ')}
                          </span>
                          {d.requested_due_date && (
                            <span className="ml-2 text-[10px] text-slate-600">
                              Usulan Jatuh Tempo: <strong>{d.requested_due_date}</strong>
                            </span>
                          )}
                          <p className="text-slate-700 mt-1 break-words">{d.reason}</p>
                          {d.reviewer_notes && (
                            <p className="text-[11px] text-slate-500 mt-1 break-words">
                              Catatan verifikator: <strong>{d.reviewer_notes}</strong>
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              d.status === 'DISETUJUI'
                                ? 'bg-emerald-100 text-emerald-800'
                                : d.status === 'DITOLAK'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {d.status}
                          </span>
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          {d.status === 'MENUNGGU' && perms.canReviewDispensation && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setReviewDispModal({ row: d, decision: 'DISETUJUI' });
                                  setReviewDispNotes('');
                                }}
                                className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-bold transition"
                              >
                                Setujui
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setReviewDispModal({ row: d, decision: 'DITOLAK' });
                                  setReviewDispNotes('');
                                }}
                                className="min-h-[34px] px-3 py-1 rounded-lg border border-rose-200 hover:bg-rose-50 disabled:opacity-50 text-rose-700 text-[11px] font-bold transition"
                              >
                                Tolak
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: AGING TUNGGAKAN & EWS HUMANIS (BK / WALI KELAS) */}
      {tab === 'EWS' && perms.isEwsViewer && (
        <div className="space-y-4 min-w-0">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-3.5">
            <div className="glass-card rounded-2xl p-4 min-w-0">
              <p className="text-[11px] font-semibold text-slate-500">Belum Jatuh Tempo</p>
              <p className="text-base sm:text-lg font-extrabold text-slate-900 mt-1 tabular-nums break-words">
                {formatRupiah(agingSummary.belumJatuhTempo.amount)}
              </p>
              <p className="text-[10px] text-slate-500">{agingSummary.belumJatuhTempo.count} tagihan</p>
            </div>
            <div className="glass-card rounded-2xl p-4 min-w-0">
              <p className="text-[11px] font-semibold text-amber-700">Lewat 1–30 Hari</p>
              <p className="text-base sm:text-lg font-extrabold text-amber-700 mt-1 tabular-nums break-words">
                {formatRupiah(agingSummary.lewat1_30.amount)}
              </p>
              <p className="text-[10px] text-slate-500">{agingSummary.lewat1_30.count} tagihan</p>
            </div>
            <div className="glass-card rounded-2xl p-4 min-w-0">
              <p className="text-[11px] font-semibold text-orange-700">Lewat 31–90 Hari</p>
              <p className="text-base sm:text-lg font-extrabold text-orange-700 mt-1 tabular-nums break-words">
                {formatRupiah(agingSummary.lewat31_90.amount)}
              </p>
              <p className="text-[10px] text-slate-500">{agingSummary.lewat31_90.count} tagihan</p>
            </div>
            <div className="glass-card rounded-2xl p-4 border border-rose-200 bg-rose-50/40 min-w-0">
              <p className="text-[11px] font-semibold text-rose-700">Lewat &gt; 90 Hari</p>
              <p className="text-base sm:text-lg font-extrabold text-rose-700 mt-1 tabular-nums break-words">
                {formatRupiah(agingSummary.lewat90Plus.amount)}
              </p>
              <p className="text-[10px] text-rose-600">{agingSummary.lewat90Plus.count} tagihan</p>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-5 space-y-3 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900">
                  Sinyal Dini (EWS) Keuangan Humanis untuk BK &amp; Wali Kelas ({filteredEwsStudents.length} siswa)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Daftar rahasia siswa dengan ≥ 2 tagihan melewati jatuh tempo sebagai bahan pendampingan
                  empatik, asesmen home visit BK, atau rekomendasi skema beasiswa/keringanan.
                </p>
              </div>
              {ewsStudents.length > 0 && (
                <div className="relative w-full sm:w-64 shrink-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={ewsSearch}
                    onChange={(e) => setEwsSearch(e.target.value)}
                    placeholder="Cari nama, NIS, atau kelas..."
                    aria-label="Cari siswa EWS keuangan"
                    className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                  {ewsSearch && (
                    <button
                      type="button"
                      onClick={() => setEwsSearch('')}
                      aria-label="Hapus pencarian EWS"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {filteredEwsStudents.length === 0 ? (
              ewsStudents.length === 0 ? (
                <EmptyState
                  compact
                  icon={<ShieldAlert className="w-5 h-5" />}
                  title="Tidak Ada Siswa Kategori EWS"
                  description="Saat ini tidak ada siswa dengan 2 atau lebih tagihan melewati jatuh tempo."
                />
              ) : (
                <NoSearchResultState compact query={ewsSearch} onReset={() => setEwsSearch('')} />
              )
            ) : (
              <div className="overflow-x-auto -mx-2 px-2">
                <table className="w-full min-w-[560px] text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2 pr-3">Siswa &amp; Kelas</th>
                      <th className="py-2 pr-3">Jumlah Tunggakan</th>
                      <th className="py-2 pr-3 text-right">Total Sisa</th>
                      <th className="py-2 text-right">Tingkat Prioritas Bantuan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredEwsStudents.map((s) => (
                      <tr key={s.studentId}>
                        <td className="py-2.5 pr-3">
                          <p className="font-bold text-slate-900">{s.studentName}</p>
                          <p className="text-[10px] text-slate-500">
                            {s.nis || '-'} • {s.classroomName || '-'}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 font-bold text-slate-800">
                          {s.overdueCount} tagihan lewat tempo
                        </td>
                        <td className="py-2.5 pr-3 text-right font-extrabold text-rose-700 tabular-nums">
                          {formatRupiah(s.totalArrears)}
                        </td>
                        <td className="py-2.5 text-right">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                              s.riskLevel === 'PRIORITAS_BANTUAN'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {s.riskLevel === 'PRIORITAS_BANTUAN'
                              ? 'Prioritas Pendampingan / Beasiswa'
                              : 'Perlu Perhatian'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: KANAL PEMBAYARAN RESMI (KHUSUS PORTAL PERSONAL) */}
      {tab === 'KANAL' && perms.isSppManage && (
        <div className="space-y-4 min-w-0">
          <form
            onSubmit={handleSaveChannel}
            noValidate
            className="glass-card rounded-2xl p-5 space-y-3.5 min-w-0"
          >
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Tambah Rekening Bank / QRIS Resmi (Hanya Tampil di Portal Orang Tua &amp; Siswa)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Demi keamanan, informasi rekening dan QRIS ini hanya tampil setelah Orang Tua/Siswa
                login dan tidak diekspos pada halaman publik `/transparansi`.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label htmlFor="ch-bank" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Nama Bank <span className="text-rose-500">*</span>
                </label>
                <input
                  id="ch-bank"
                  type="text"
                  required
                  maxLength={100}
                  disabled={busy}
                  aria-invalid={Boolean(channelErrors.bank_name) || undefined}
                  placeholder="Mis. BSI / BRI / Bank Jateng"
                  value={newChannel.bank_name}
                  onChange={(e) => {
                    setNewChannel({ ...newChannel, bank_name: e.target.value });
                    if (channelErrors.bank_name) {
                      setChannelErrors((p) => ({ ...p, bank_name: undefined }));
                    }
                  }}
                  className={INPUT_CLS}
                />
                <FormFieldFeedback error={channelErrors.bank_name} />
              </div>
              <div>
                <label htmlFor="ch-number" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Nomor Rekening <span className="text-rose-500">*</span>
                </label>
                <input
                  id="ch-number"
                  type="text"
                  required
                  maxLength={60}
                  disabled={busy}
                  aria-invalid={Boolean(channelErrors.account_number) || undefined}
                  placeholder="Nomor Rekening"
                  value={newChannel.account_number}
                  onChange={(e) => {
                    setNewChannel({ ...newChannel, account_number: e.target.value });
                    if (channelErrors.account_number) {
                      setChannelErrors((p) => ({ ...p, account_number: undefined }));
                    }
                  }}
                  className={`${INPUT_CLS} font-mono`}
                />
                <FormFieldFeedback error={channelErrors.account_number} />
              </div>
              <div>
                <label htmlFor="ch-holder" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Atas Nama Rekening <span className="text-rose-500">*</span>
                </label>
                <input
                  id="ch-holder"
                  type="text"
                  required
                  maxLength={120}
                  disabled={busy}
                  aria-invalid={Boolean(channelErrors.account_holder) || undefined}
                  placeholder="Atas Nama Rekening"
                  value={newChannel.account_holder}
                  onChange={(e) => {
                    setNewChannel({ ...newChannel, account_holder: e.target.value });
                    if (channelErrors.account_holder) {
                      setChannelErrors((p) => ({ ...p, account_holder: undefined }));
                    }
                  }}
                  className={INPUT_CLS}
                />
                <FormFieldFeedback error={channelErrors.account_holder} />
              </div>
              <div>
                <label htmlFor="ch-purpose" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Peruntukan
                </label>
                <select
                  id="ch-purpose"
                  disabled={busy}
                  value={newChannel.purpose}
                  onChange={(e) =>
                    setNewChannel({
                      ...newChannel,
                      purpose: e.target.value as 'SPP' | 'KOMITE' | 'SEMUA',
                    })
                  }
                  className={INPUT_CLS}
                >
                  <option value="SEMUA">Untuk SPP &amp; Komite</option>
                  <option value="SPP">Khusus SPP</option>
                  <option value="KOMITE">Khusus Iuran Komite</option>
                </select>
              </div>
              <div>
                <label htmlFor="ch-qris" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  URL Gambar QRIS Resmi (Opsional)
                </label>
                <input
                  id="ch-qris"
                  type="text"
                  maxLength={2048}
                  disabled={busy}
                  aria-invalid={Boolean(channelErrors.qris_image_url) || undefined}
                  placeholder="https://..."
                  value={newChannel.qris_image_url}
                  onChange={(e) => {
                    setNewChannel({ ...newChannel, qris_image_url: e.target.value });
                    if (channelErrors.qris_image_url) {
                      setChannelErrors((p) => ({ ...p, qris_image_url: undefined }));
                    }
                  }}
                  className={INPUT_CLS}
                />
                <FormFieldFeedback error={channelErrors.qris_image_url} />
              </div>
              <div>
                <label htmlFor="ch-notes" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Catatan Transfer (Opsional)
                </label>
                <input
                  id="ch-notes"
                  type="text"
                  maxLength={300}
                  disabled={busy}
                  placeholder="Mis. cantumkan NIS siswa"
                  value={newChannel.notes}
                  onChange={(e) => setNewChannel({ ...newChannel, notes: e.target.value })}
                  className={INPUT_CLS}
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              aria-busy={busy || undefined}
              className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 transition"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Tambah Kanal Pembayaran
            </button>
          </form>

          <div className="glass-card rounded-2xl p-5 space-y-2.5 min-w-0">
            <h4 className="text-sm font-bold text-slate-900">
              Kanal Pembayaran Aktif ({channels.length})
            </h4>
            {channels.length === 0 ? (
              <EmptyState
                compact
                icon={<Building2 className="w-5 h-5" />}
                title="Belum Ada Kanal Pembayaran"
                description="Tambahkan rekening bank atau QRIS resmi agar Orang Tua & Siswa melihat instruksi transfer yang valid di Portal Personal."
              />
            ) : (
              channels.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 flex items-center justify-between gap-3 min-w-0"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 break-words">
                      {ch.bank_name} —{' '}
                      <span className="font-mono text-emerald-700 break-all">{ch.account_number}</span>
                    </p>
                    <p className="text-[11px] text-slate-600 break-words">
                      a.n. {ch.account_holder} • Peruntukan: <strong>{ch.purpose}</strong>
                      {ch.notes ? ` • ${ch.notes}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Hapus kanal ${ch.bank_name}`}
                    onClick={() =>
                      setConfirmModal({
                        title: 'Hapus Kanal Pembayaran?',
                        description: `Rekening ${ch.bank_name} (${ch.account_number} a.n. ${ch.account_holder}) akan dihapus dari Portal Orang Tua & Siswa.`,
                        confirmLabel: 'Ya, Hapus Kanal',
                        tone: 'rose',
                        onConfirm: async () => {
                          const ok = await postAction(
                            {
                              action: 'SAVE_PAYMENT_CHANNELS',
                              channels: channels.filter((x) => x.id !== ch.id),
                            },
                            'Kanal pembayaran berhasil dihapus.'
                          );
                          if (ok) setConfirmModal(null);
                        },
                      })
                    }
                    className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] rounded-xl text-rose-600 hover:bg-rose-50 disabled:opacity-50 shrink-0 transition"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Aksi Finansial / Destruktif */}
      {confirmModal && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="pengayaan-confirm-title"
          aria-describedby="pengayaan-confirm-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeConfirmModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={confirmModalRef}
            className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`p-2.5 rounded-2xl shrink-0 ${
                    confirmModal.tone === 'rose'
                      ? 'bg-rose-100 text-rose-600'
                      : confirmModal.tone === 'amber'
                      ? 'bg-amber-100 text-amber-700'
                      : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  {confirmModal.tone === 'rose' ? (
                    <AlertTriangle className="w-5 h-5" />
                  ) : confirmModal.tone === 'amber' ? (
                    <Bell className="w-5 h-5" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 id="pengayaan-confirm-title" className="text-base font-bold text-slate-900">
                    {confirmModal.title}
                  </h2>
                  <p
                    id="pengayaan-confirm-desc"
                    className="text-xs text-slate-600 mt-1 leading-relaxed break-words"
                  >
                    {confirmModal.description}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={closeConfirmModal}
                aria-label="Tutup dialog konfirmasi"
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {confirmModal.details && confirmModal.details.length > 0 && (
              <div className="px-5 pb-4 sm:px-6 overflow-y-auto flex-1 min-h-0">
                <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2 text-xs">
                  {confirmModal.details.map((d) => (
                    <div key={d.label} className="flex justify-between gap-2">
                      <span className="text-slate-500">{d.label}</span>
                      <strong className="text-slate-900 text-right tabular-nums break-words">
                        {d.value}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={closeConfirmModal}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                aria-busy={busy || undefined}
                onClick={() => void confirmModal.onConfirm()}
                className={`w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs ${
                  confirmModal.tone === 'rose'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : confirmModal.tone === 'amber'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{busy ? 'Memproses...' : confirmModal.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Review Dispensasi (Setujui / Tolak dengan Catatan Verifikator) */}
      {reviewDispModal && perms.canReviewDispensation && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="review-disp-title"
          aria-describedby="review-disp-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeReviewDispModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={reviewDispModalRef}
            className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`p-2.5 rounded-2xl shrink-0 ${
                    reviewDispModal.decision === 'DISETUJUI'
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-rose-100 text-rose-600'
                  }`}
                >
                  {reviewDispModal.decision === 'DISETUJUI' ? (
                    <CheckCircle2 className="w-5 h-5" />
                  ) : (
                    <XCircle className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 id="review-disp-title" className="text-base font-bold text-slate-900">
                    {reviewDispModal.decision === 'DISETUJUI'
                      ? 'Setujui Permohonan Dispensasi?'
                      : 'Tolak Permohonan Dispensasi?'}
                  </h2>
                  <p id="review-disp-desc" className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Permohonan{' '}
                    <strong>{reviewDispModal.row.request_type.replace(/_/g, ' ')}</strong> untuk{' '}
                    <strong>{reviewDispModal.row.student?.full_name || 'Siswa'}</strong>.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={closeReviewDispModal}
                aria-label="Tutup dialog review dispensasi"
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pb-4 sm:px-6 space-y-2 overflow-y-auto flex-1 min-h-0">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs text-slate-700 break-words">
                <p className="text-[10px] font-semibold uppercase text-slate-400 mb-0.5">
                  Alasan Orang Tua
                </p>
                {reviewDispModal.row.reason}
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="review-disp-notes"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Catatan Verifikator (Opsional)
                  </label>
                  <span className="text-[10px] text-slate-400 tabular-nums">
                    {reviewDispNotes.length}/500
                  </span>
                </div>
                <textarea
                  id="review-disp-notes"
                  rows={3}
                  maxLength={500}
                  disabled={busy}
                  value={reviewDispNotes}
                  onChange={(e) => setReviewDispNotes(e.target.value)}
                  placeholder="Mis. Disetujui sesuai usulan jatuh tempo / Mohon hubungi Bendahara..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 resize-none disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={closeReviewDispModal}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                aria-busy={busy || undefined}
                onClick={async () => {
                  const ok = await postAction(
                    {
                      action: 'REVIEW_DISPENSATION',
                      id: reviewDispModal.row.id,
                      decision: reviewDispModal.decision,
                      reviewer_notes: reviewDispNotes.trim() || null,
                    },
                    reviewDispModal.decision === 'DISETUJUI'
                      ? 'Dispensasi disetujui & notifikasi dikirim ke Orang Tua.'
                      : 'Dispensasi ditolak & notifikasi dikirim ke Orang Tua.'
                  );
                  if (ok) {
                    setReviewDispModal(null);
                    setReviewDispNotes('');
                  }
                }}
                className={`w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs ${
                  reviewDispModal.decision === 'DISETUJUI'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {busy
                    ? 'Memproses...'
                    : reviewDispModal.decision === 'DISETUJUI'
                    ? 'Ya, Setujui'
                    : 'Ya, Tolak'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      <SessionExpiredModal
        open={showSessionExpiredModal}
        loginHref={loginHref}
        onDismiss={() => {
          setSessionExpired(false);
          setUnauthDismissed(true);
        }}
      />
    </div>
  );
}
