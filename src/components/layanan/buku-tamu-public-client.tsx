'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  Copy,
  Info,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { SignaturePad } from './signature-pad';
import {
  encodeCaptchaHeader,
  SmartCaptchaBadge,
  SmartCaptchaMount,
  useSmartCaptcha,
} from '@/components/security/smart-captcha';
import {
  BUKU_TAMU_MAX_TOTAL_GUESTS,
  DAY_LABELS_ID,
  type BukuTamuVisitMember,
  type BukuTamuVisitType,
  type ServiceHoursMap,
} from '@/lib/layanan/types';

const LAST_CODE_STORAGE_KEY = 'simms_buku_tamu_last_code';

interface PublicConfigResponse {
  configured: boolean;
  error?: string;
  serviceWindow: {
    isOpen: boolean;
    reason: string | null;
    todayDateWib: string;
    todayTimeWib: string;
    todayDayLabel: string;
    todaySchedule: { enabled: boolean; open: string; close: string };
  };
  settings: {
    service_hours_json: ServiceHoursMap;
    service_info_text: string;
    guest_rules_text: string;
    show_public_feedback: boolean;
  };
  upcomingClosures: Array<{ id: string; start_date: string; end_date: string; reason: string }>;
  categories: Array<{ id: string; name: string }>;
  units: Array<{ id: string; name: string }>;
  gtkList: Array<{ id: string; full_name: string }>;
  stats: {
    todayVisits: number;
    todayPeople: number;
    monthVisits: number;
    monthPeople: number;
    yearVisits: number;
    yearPeople: number;
    totalVisits: number;
    totalPeople: number;
    averageRating: number | null;
    ratingCount: number;
    categoryBreakdown: Array<{ name: string; visits: number; people: number }>;
  };
  publicFeedbacks: Array<{
    id: string;
    displayName: string;
    displayInstitution: string | null;
    rating: number;
    feedbackText: string;
    submittedAt: string;
  }>;
}

interface StatusVisitData {
  id: string;
  visit_code: string;
  visit_date: string;
  visit_type: BukuTamuVisitType;
  guest_name: string;
  institution_name: string;
  total_guests: number;
  category_name_snapshot: string;
  unit_name_snapshot: string;
  target_gtk_name_snapshot: string | null;
  purpose: string;
  status: 'MENUNGGU_VERIFIKASI' | 'SEDANG_BERKUNJUNG' | 'SELESAI' | 'DITOLAK';
  submitted_at: string;
  verified_at: string | null;
  verified_by_name: string | null;
  rejection_reason: string | null;
  checked_out_at: string | null;
  rating: number | null;
  feedback_text: string | null;
  feedback_is_anonymous: boolean;
  canSelfCheckout: boolean;
  canSubmitFeedback: boolean;
}

function formatWibLocal(iso?: string | null): string {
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

export function BukuTamuPublicClient() {
  const [activeTab, setActiveTab] = useState<'form' | 'status'>('form');
  const [config, setConfig] = useState<PublicConfigResponse | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);

  // Form state
  const [visitType, setVisitType] = useState<BukuTamuVisitType>('INDIVIDU');
  const [guestName, setGuestName] = useState('');
  const [institutionName, setInstitutionName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [targetGtkProfileId, setTargetGtkProfileId] = useState('');
  const [gtkSearch, setGtkSearch] = useState('');
  const [purpose, setPurpose] = useState('');
  const [members, setMembers] = useState<BukuTamuVisitMember[]>([]);
  const [signatureDataUrl, setSignatureDataUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [duplicateVisitCode, setDuplicateVisitCode] = useState<string | null>(null);
  const [submittedCode, setSubmittedCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const configAbortRef = useRef<AbortController | null>(null);
  const statusAbortRef = useRef<AbortController | null>(null);

  // Status check state
  const [savedLastCode, setSavedLastCode] = useState<string>('');
  const [statusCodeInput, setStatusCodeInput] = useState('');
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusVisit, setStatusVisit] = useState<StatusVisitData | null>(null);
  const [checkingOut, setCheckingOut] = useState(false);

  // Feedback state
  const [rating, setRating] = useState<number>(5);
  const [feedbackText, setFeedbackText] = useState('');
  const [showFeedbackConfirm, setShowFeedbackConfirm] = useState(false);
  const [feedbackAnonymous, setFeedbackAnonymous] = useState(false);
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  const captcha = useSmartCaptcha(true, { action: 'buku_tamu' });

  const loadConfig = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    configAbortRef.current?.abort();
    const controller = new AbortController();
    configAbortRef.current = controller;

    if (!silent) {
      setLoadingConfig(true);
      setConfigError(null);
    }
    try {
      const res = await fetch('/api/public/buku-tamu/config', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as PublicConfigResponse;
      if (controller.signal.aborted) return;
      if (!res.ok) {
        if (!silent) {
          setConfigError(data.error || 'Layanan Buku Tamu belum tersedia.');
          setConfig(null);
        }
      } else {
        setConfig(data);
        setConfigError(null);
        if (data.categories.length > 0) {
          setCategoryId((prev) =>
            prev && data.categories.some((c) => c.id === prev) ? prev : data.categories[0].id
          );
        }
        if (data.units.length > 0) {
          setUnitId((prev) =>
            prev && data.units.some((u) => u.id === prev) ? prev : data.units[0].id
          );
        }
      }
    } catch {
      if (!controller.signal.aborted && !silent) {
        setConfigError('Gagal memuat data layanan Buku Tamu. Periksa koneksi internet Anda.');
      }
    } finally {
      if (!controller.signal.aborted && !silent) {
        setLoadingConfig(false);
      }
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadConfig();
      try {
        const stored = window.localStorage.getItem(LAST_CODE_STORAGE_KEY);
        if (stored) {
          setSavedLastCode(stored);
          setStatusCodeInput(stored);
        }
      } catch {
        // ignore storage errors
      }
    }, 0);
    return () => {
      window.clearTimeout(t);
      configAbortRef.current?.abort();
      statusAbortRef.current?.abort();
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, [loadConfig]);

  useEffect(() => {
    if (!showFeedbackConfirm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submittingFeedback) {
        setShowFeedbackConfirm(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showFeedbackConfirm, submittingFeedback]);

  const filteredGtk = useMemo(() => {
    const list = config?.gtkList || [];
    const q = gtkSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((g) => g.full_name.toLowerCase().includes(q));
  }, [config?.gtkList, gtkSearch]);

  const handleVisitTypeChange = (nextType: BukuTamuVisitType) => {
    setVisitType(nextType);
    if (nextType === 'ROMBONGAN' && members.length === 0) {
      setMembers([emptyMember()]);
    }
    if (nextType === 'INDIVIDU') {
      setMembers([]);
    }
  };

  const handleAddMember = () => {
    if (1 + members.length >= BUKU_TAMU_MAX_TOTAL_GUESTS) return;
    setMembers((prev) => [...prev, emptyMember()]);
  };

  const handleRemoveMember = (index: number) => {
    setMembers((prev) => prev.filter((_, i) => i !== index));
  };

  const handleMemberChange = (index: number, patch: Partial<BukuTamuVisitMember>) => {
    setMembers((prev) => prev.map((m, i) => (i === index ? { ...m, ...patch } : m)));
  };

  const resetFormForNextGuest = () => {
    setVisitType('INDIVIDU');
    setGuestName('');
    setInstitutionName('');
    setPhoneNumber('');
    setTargetGtkProfileId('');
    setGtkSearch('');
    setPurpose('');
    setMembers([]);
    setSignatureDataUrl('');
    setSubmitError(null);
    setDuplicateVisitCode(null);
    setSubmittedCode(null);
    setCopiedCode(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);
    setDuplicateVisitCode(null);

    const trimmedName = guestName.trim();
    const trimmedInstitution = institutionName.trim();
    const trimmedPhone = phoneNumber.trim();
    const cleanedPhoneDigits = trimmedPhone.replace(/[^0-9+]/g, '');
    const trimmedPurpose = purpose.trim();

    if (trimmedName.length < 2) {
      setSubmitError('Nama lengkap tamu minimal 2 karakter.');
      return;
    }
    if (!trimmedInstitution) {
      setSubmitError('Asal instansi / alamat wajib diisi.');
      return;
    }
    if (cleanedPhoneDigits.length < 8) {
      setSubmitError('Nomor HP/WhatsApp tidak valid (minimal 8 digit).');
      return;
    }
    if (!categoryId || !unitId) {
      setSubmitError('Kategori tamu dan unit tujuan wajib dipilih.');
      return;
    }
    if (trimmedPurpose.length < 3) {
      setSubmitError('Keperluan kunjungan minimal 3 karakter.');
      return;
    }
    if (visitType === 'ROMBONGAN') {
      if (members.length < 1) {
        setSubmitError('Kunjungan rombongan minimal menyertakan 1 anggota selain ketua.');
        return;
      }
      for (let i = 0; i < members.length; i++) {
        const m = members[i];
        if (!m.full_name.trim()) {
          setSubmitError(`Nama lengkap Anggota #${i + 1} wajib diisi.`);
          return;
        }
        if (!m.same_institution_as_leader && !(m.institution_name || '').trim()) {
          setSubmitError(`Nama asal instansi Anggota #${i + 1} wajib diisi.`);
          return;
        }
      }
    }
    if (!signatureDataUrl) {
      setSubmitError('Tanda tangan digital wajib dibubuhkan sebelum mengirim.');
      return;
    }

    setSubmitting(true);
    try {
      const captchaPayload = await captcha.executeCaptcha();
      if (!captchaPayload) {
        setSubmitError('Verifikasi keamanan (CAPTCHA) belum selesai. Silakan coba lagi.');
        return;
      }

      const res = await fetch('/api/public/buku-tamu', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-captcha-payload': encodeCaptchaHeader(captchaPayload),
        },
        body: JSON.stringify({
          visitType,
          guestName: trimmedName,
          institutionName: trimmedInstitution,
          phoneNumber: trimmedPhone,
          categoryId,
          unitId,
          targetGtkProfileId: targetGtkProfileId || null,
          purpose: trimmedPurpose,
          members: visitType === 'ROMBONGAN' ? members : [],
          signatureDataUrl,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitError(data.error || 'Gagal mengirim buku tamu.');
        if (data.visitCode) {
          setStatusCodeInput(data.visitCode);
          setDuplicateVisitCode(data.visitCode);
        }
        return;
      }

      setSubmittedCode(data.visitCode);
      setSavedLastCode(data.visitCode);
      setStatusCodeInput(data.visitCode);
      try {
        window.localStorage.setItem(LAST_CODE_STORAGE_KEY, data.visitCode);
      } catch {
        // ignore
      }
      void loadConfig({ silent: true });
    } catch {
      setSubmitError('Terjadi kesalahan jaringan. Silakan coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedCode(false);
        copiedTimerRef.current = null;
      }, 2000);
    } catch {
      // ignore
    }
  };

  const handleLookupStatus = async (overrideCode?: string, options?: { keepFeedbackSuccess?: boolean }) => {
    const code = (overrideCode ?? statusCodeInput).trim().toUpperCase();
    if (!code) {
      setStatusError('Masukkan kode kunjungan Anda.');
      return;
    }

    statusAbortRef.current?.abort();
    const controller = new AbortController();
    statusAbortRef.current = controller;

    setStatusCodeInput(code);
    setStatusLoading(true);
    setStatusError(null);
    if (!options?.keepFeedbackSuccess) {
      setFeedbackSuccess(null);
    }
    setShowFeedbackConfirm(false);

    try {
      const res = await fetch(`/api/public/buku-tamu/status?code=${encodeURIComponent(code)}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setStatusError(data.error || 'Kode kunjungan tidak ditemukan.');
        setStatusVisit(null);
      } else {
        setStatusVisit(data.visit);
        setRating(5);
        setFeedbackText('');
        setFeedbackAnonymous(false);
      }
    } catch {
      if (!controller.signal.aborted) {
        setStatusError('Gagal memeriksa status kunjungan. Periksa koneksi internet Anda.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setStatusLoading(false);
      }
    }
  };

  const handleSelfCheckout = async () => {
    if (!statusVisit || checkingOut) return;
    setCheckingOut(true);
    setStatusError(null);
    try {
      const res = await fetch('/api/public/buku-tamu/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: statusVisit.visit_code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusError(data.error || 'Gagal melakukan check-out.');
      } else {
        await handleLookupStatus(statusVisit.visit_code);
        void loadConfig({ silent: true });
      }
    } catch {
      setStatusError('Terjadi kesalahan jaringan saat check-out.');
    } finally {
      setCheckingOut(false);
    }
  };

  const handleConfirmSubmitFeedback = async () => {
    if (!statusVisit || submittingFeedback) return;
    setSubmittingFeedback(true);
    setStatusError(null);
    try {
      const res = await fetch('/api/public/buku-tamu/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: statusVisit.visit_code,
          rating,
          feedbackText: feedbackText.trim(),
          isAnonymous: feedbackAnonymous,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusError(data.error || 'Gagal mengirim rating & kesan/pesan.');
      } else {
        setShowFeedbackConfirm(false);
        setFeedbackText('');
        setFeedbackAnonymous(false);
        setFeedbackSuccess('Terima kasih! Rating dan kesan/pesan Anda berhasil tersimpan.');
        await handleLookupStatus(statusVisit.visit_code, { keepFeedbackSuccess: true });
        void loadConfig({ silent: true });
      }
    } catch {
      setStatusError('Terjadi kesalahan jaringan saat mengirim ulasan.');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  if (loadingConfig) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-6 animate-pulse">
        <div className="h-44 rounded-3xl bg-slate-200/70" />
        <div className="h-96 rounded-3xl bg-slate-200/60" />
      </div>
    );
  }

  if (configError || !config) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14">
        <div className="rounded-3xl border border-amber-200 bg-amber-50 p-6 sm:p-8 text-center space-y-4">
          <AlertCircle className="w-10 h-10 text-amber-600 mx-auto" />
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-slate-900">Layanan Buku Tamu Belum Tersedia</h1>
            <p className="text-sm text-slate-600">{configError || 'Silakan hubungi petugas madrasah.'}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadConfig()}
            className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50"
          >
            <RefreshCw className="w-4 h-4" />
            Coba Muat Ulang
          </button>
        </div>
      </div>
    );
  }

  const isOpen = config.serviceWindow.isOpen;

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6 overflow-x-hidden min-w-0">
      <SmartCaptchaMount captcha={captcha} />

      {/* Header Hero */}
      <section className="glass-card rounded-3xl p-5 sm:p-8 space-y-5 border border-slate-200/80 bg-white/90 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              <BookOpenCheck className="w-3.5 h-3.5" />
              Layanan Penerimaan Tamu Digital
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              Buku Tamu Madrasah
            </h1>
            <p className="text-sm text-slate-600 max-w-2xl whitespace-pre-line">
              {config.settings.service_info_text}
            </p>
          </div>
          <div
            className={`shrink-0 rounded-2xl px-4 py-3 border text-xs space-y-1 ${
              isOpen
                ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800'
                : 'bg-rose-50/80 border-rose-200 text-rose-800'
            }`}
          >
            <div className="font-bold flex items-center gap-1.5">
              <Clock className="w-4 h-4" />
              <span>{isOpen ? 'Layanan Sedang Buka' : 'Layanan Sedang Tutup'}</span>
            </div>
            <div>
              {config.serviceWindow.todayDayLabel}, {config.serviceWindow.todayTimeWib} WIB
            </div>
            {config.serviceWindow.todaySchedule.enabled && (
              <div className="opacity-80">
                Jam hari ini: {config.serviceWindow.todaySchedule.open} –{' '}
                {config.serviceWindow.todaySchedule.close} WIB
              </div>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-2 gap-2 pt-3 border-t border-slate-200/80">
          <button
            type="button"
            onClick={() => setActiveTab('form')}
            className={`flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 px-2.5 sm:px-4 rounded-xl text-xs sm:text-sm font-semibold transition min-w-0 ${
              activeTab === 'form'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            <BookOpenCheck className="w-4 h-4 shrink-0" />
            <span className="truncate">Isi Buku Tamu</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('status')}
            className={`flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 px-2.5 sm:px-4 rounded-xl text-xs sm:text-sm font-semibold transition min-w-0 ${
              activeTab === 'status'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            <Search className="w-4 h-4 shrink-0" />
            <span className="truncate">Cek Status</span>
          </button>
        </div>
      </section>

      {/* Main Content */}
      {activeTab === 'form' ? (
        <section className="rounded-3xl border border-slate-200/80 bg-white p-5 sm:p-8 shadow-sm space-y-6">
          {submittedCode ? (
            <div className="py-6 text-center space-y-5 max-w-lg mx-auto">
              <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-xl font-extrabold text-slate-900">
                  Pendaftaran Buku Tamu Berhasil!
                </h2>
                <p className="text-sm text-slate-600">
                  Data kunjungan Anda telah terkirim ke Guru Piket hari ini. Tunjukkan kode kunjungan
                  berikut kepada petugas untuk proses verifikasi kehadiran:
                </p>
              </div>
              <div className="rounded-2xl bg-emerald-50 border-2 border-emerald-200 px-6 py-4 space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  Kode Kunjungan Anda
                </div>
                <div className="text-xl sm:text-3xl font-mono font-extrabold text-emerald-900 tracking-wider sm:tracking-widest break-all">
                  {submittedCode}
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyCode(submittedCode)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-900 bg-white border border-emerald-200 px-3 py-1.5 rounded-xl"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedCode ? 'Kode Disalin!' : 'Salin Kode'}
                </button>
              </div>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('status');
                    handleLookupStatus(submittedCode);
                  }}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold px-5 py-2.5 rounded-xl"
                >
                  <Search className="w-4 h-4" />
                  Cek Status Sekarang
                </button>
                <button
                  type="button"
                  onClick={resetFormForNextGuest}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold px-5 py-2.5 rounded-xl"
                >
                  <Plus className="w-4 h-4" />
                  Isi untuk Tamu Berikutnya
                </button>
              </div>
            </div>
          ) : !isOpen ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3">
              <CalendarClock className="w-10 h-10 text-rose-600 mx-auto" />
              <h2 className="text-lg font-bold text-slate-900">
                Pengisian Buku Tamu Publik Sedang Ditutup
              </h2>
              <p className="text-sm text-rose-800 max-w-xl mx-auto">
                {config.serviceWindow.reason || 'Di luar jam operasional layanan.'}
              </p>
              <p className="text-xs text-slate-600">
                Anda tetap dapat mengecek status kunjungan sebelumnya atau melakukan Check-Out melalui
                tab <strong>Cek Status & Check-Out</strong>.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {submitError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span className="break-words">{submitError}</span>
                  </div>
                  {duplicateVisitCode && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('status');
                        void handleLookupStatus(duplicateVisitCode);
                      }}
                      className="shrink-0 inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition"
                    >
                      <Search className="w-3.5 h-3.5" />
                      Cek Status {duplicateVisitCode}
                    </button>
                  )}
                </div>
              )}

              {/* Tipe Kunjungan: Individu vs Rombongan */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    Jenis Kunjungan <span className="text-rose-600">*</span>
                  </label>
                  <select
                    value={visitType}
                    onChange={(e) => handleVisitTypeChange(e.target.value as BukuTamuVisitType)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="INDIVIDU">Individu (1 Orang)</option>
                    <option value="ROMBONGAN">Rombongan (2 – {BUKU_TAMU_MAX_TOTAL_GUESTS} Orang)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    Kategori Tamu <span className="text-rose-600">*</span>
                  </label>
                  <select
                    required
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">-- Pilih Kategori Tamu --</option>
                    {config.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Identitas Tamu / Ketua Rombongan */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    {visitType === 'ROMBONGAN' ? 'Nama Ketua / Perwakilan' : 'Nama Lengkap'}{' '}
                    <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="Contoh: Ahmad Fauzi"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    Asal Instansi / Alamat <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={160}
                    value={institutionName}
                    onChange={(e) => setInstitutionName(e.target.value)}
                    placeholder="Contoh: Kemenag Kab. / Wali Siswa IX-A"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    No. HP / WhatsApp <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={30}
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="08xxxxxxxxxx"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Anggota Rombongan Dinamis */}
              {visitType === 'ROMBONGAN' && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <Users className="w-4 h-4 text-emerald-700" />
                        Daftar Anggota Rombongan (Total: {1 + members.length} / {BUKU_TAMU_MAX_TOTAL_GUESTS} Orang)
                      </h3>
                      <p className="text-xs text-slate-600">
                        Tambahkan identitas anggota selain ketua/perwakilan. Tanda tangan digital cukup 1
                        orang (ketua/perwakilan).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddMember}
                      disabled={1 + members.length >= BUKU_TAMU_MAX_TOTAL_GUESTS}
                      className="inline-flex items-center gap-1 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white px-3 py-1.5 rounded-xl"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Tambah Anggota
                    </button>
                  </div>

                  <div className="space-y-3">
                    {members.map((m, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-emerald-800">
                            Anggota #{idx + 1}
                          </span>
                          {members.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveMember(idx)}
                              className="inline-flex items-center gap-1 text-xs text-rose-600 hover:text-rose-700 font-medium"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Hapus
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                            <label className="text-[11px] font-semibold text-slate-700">
                              Nama Lengkap <span className="text-rose-600">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              maxLength={120}
                              value={m.full_name}
                              onChange={(e) =>
                                handleMemberChange(idx, { full_name: e.target.value })
                              }
                              placeholder="Nama lengkap anggota"
                              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-semibold text-slate-700">
                              Jabatan / Keterangan (Opsional)
                            </label>
                            <input
                              type="text"
                              maxLength={120}
                              value={m.role_or_note || ''}
                              onChange={(e) =>
                                handleMemberChange(idx, { role_or_note: e.target.value })
                              }
                              placeholder="Contoh: Staf / Guru Pendamping"
                              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-semibold text-slate-700">
                              No. HP (Opsional)
                            </label>
                            <input
                              type="tel"
                              maxLength={30}
                              value={m.phone_number || ''}
                              onChange={(e) =>
                                handleMemberChange(idx, { phone_number: e.target.value })
                              }
                              placeholder="08xxxxxxxxxx"
                              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="text-[11px] font-semibold text-slate-700">
                              Asal Instansi Anggota
                            </label>
                            <select
                              value={m.same_institution_as_leader ? 'same' : 'different'}
                              onChange={(e) =>
                                handleMemberChange(idx, {
                                  same_institution_as_leader: e.target.value === 'same',
                                  institution_name:
                                    e.target.value === 'same' ? '' : m.institution_name || '',
                                })
                              }
                              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                            >
                              <option value="same">Sama dengan ketua/perwakilan rombongan</option>
                              <option value="different">
                                Berbeda dengan ketua/perwakilan rombongan
                              </option>
                            </select>
                          </div>
                          {!m.same_institution_as_leader && (
                            <div>
                              <label className="text-[11px] font-semibold text-slate-700">
                                Nama Asal Instansi Anggota <span className="text-rose-600">*</span>
                              </label>
                              <input
                                type="text"
                                required
                                maxLength={160}
                                value={m.institution_name || ''}
                                onChange={(e) =>
                                  handleMemberChange(idx, { institution_name: e.target.value })
                                }
                                placeholder="Tuliskan asal instansi anggota"
                                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Tujuan Kunjungan */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    Unit / Bagian Tujuan <span className="text-rose-600">*</span>
                  </label>
                  <select
                    required
                    value={unitId}
                    onChange={(e) => setUnitId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">-- Pilih Unit Tujuan --</option>
                    {config.units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    GTK yang Ingin Ditemui <span className="text-slate-400 font-normal">(Opsional)</span>
                  </label>
                  <input
                    type="text"
                    value={gtkSearch}
                    onChange={(e) => setGtkSearch(e.target.value)}
                    placeholder="Cari nama GTK..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none"
                  />
                  <select
                    value={targetGtkProfileId}
                    onChange={(e) => setTargetGtkProfileId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">-- Tidak memilih GTK tertentu --</option>
                    {filteredGtk.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Keperluan */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Keperluan Kunjungan <span className="text-rose-600">*</span>
                  </label>
                  <span className="text-[11px] text-slate-400">{purpose.length}/600</span>
                </div>
                <textarea
                  required
                  rows={3}
                  maxLength={600}
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="Jelaskan secara singkat maksud dan tujuan kunjungan Anda..."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
                />
              </div>

              {/* Tanda Tangan Digital */}
              <SignaturePad
                value={signatureDataUrl}
                onChange={setSignatureDataUrl}
                required
                label={
                  visitType === 'ROMBONGAN'
                    ? 'Tanda Tangan Digital (Ketua / Perwakilan Rombongan)'
                    : 'Tanda Tangan Digital'
                }
              />

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t border-slate-100">
                <SmartCaptchaBadge captcha={captcha} />
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-bold px-6 py-3 rounded-xl shadow-sm transition"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Mengirim...
                    </>
                  ) : (
                    <>
                      <UserCheck className="w-4 h-4" />
                      Kirim Buku Tamu
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </section>
      ) : (
        /* TAB CEK STATUS, CHECK-OUT MANDIRI & RATING */
        <section className="rounded-3xl border border-slate-200/80 bg-white p-5 sm:p-8 shadow-sm space-y-6">
          <div className="space-y-3">
            <h2 className="text-lg font-bold text-slate-900">
              Cek Status Kunjungan, Check-Out & Ulasan Layanan
            </h2>
            <p className="text-xs text-slate-600">
              Masukkan Kode Kunjungan (contoh: <span className="font-mono font-semibold">BT-261217-K7M4</span>) untuk melihat status verifikasi, melakukan Check-Out mandiri, atau mengisi kesan/pesan layanan.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleLookupStatus();
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={statusCodeInput}
                onChange={(e) => setStatusCodeInput(e.target.value.toUpperCase())}
                placeholder="Masukkan Kode Kunjungan (BT-...)"
                aria-label="Kode Kunjungan"
                className="flex-1 min-w-0 rounded-xl border border-slate-300 px-4 py-2.5 min-h-[42px] text-sm font-mono uppercase text-slate-900 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
              />
              <button
                type="submit"
                disabled={statusLoading}
                className="inline-flex items-center justify-center gap-2 min-h-[42px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold px-5 py-2.5 rounded-xl transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                {statusLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                Cek Status
              </button>
            </form>
            {savedLastCode && savedLastCode !== statusCodeInput && (
              <button
                type="button"
                onClick={() => handleLookupStatus(savedLastCode)}
                className="text-xs font-semibold text-emerald-700 hover:underline"
              >
                Gunakan kode terakhir di perangkat ini: {savedLastCode}
              </button>
            )}
          </div>

          {statusError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {statusError}
            </div>
          )}
          {feedbackSuccess && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              {feedbackSuccess}
            </div>
          )}

          {!statusVisit && !statusLoading && !statusError && (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center space-y-1.5">
              <Search className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-xs font-semibold text-slate-700">
                Belum ada kode kunjungan yang diperiksa
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Masukkan kode kunjungan yang Anda terima setelah mengisi Buku Tamu untuk memantau verifikasi petugas, melakukan Check-Out mandiri, atau memberi ulasan layanan.
              </p>
            </div>
          )}

          {statusVisit && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <span className="text-xs text-slate-500">Kode Kunjungan</span>
                  <div className="text-lg font-mono font-extrabold text-slate-900">
                    {statusVisit.visit_code}
                  </div>
                </div>
                <span
                  className={`inline-flex px-3 py-1 rounded-full text-xs font-bold ${
                    statusVisit.status === 'SEDANG_BERKUNJUNG'
                      ? 'bg-emerald-100 text-emerald-800'
                      : statusVisit.status === 'SELESAI'
                        ? 'bg-sky-100 text-sky-800'
                        : statusVisit.status === 'DITOLAK'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {statusVisit.status === 'MENUNGGU_VERIFIKASI'
                    ? 'Menunggu Verifikasi Piket'
                    : statusVisit.status === 'SEDANG_BERKUNJUNG'
                      ? 'Terverifikasi — Sedang Berkunjung'
                      : statusVisit.status === 'SELESAI'
                        ? 'Selesai (Check-Out)'
                        : 'Ditolak'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-xs text-slate-500">Nama Tamu / Ketua</div>
                  <div className="font-semibold text-slate-900">
                    {statusVisit.guest_name}
                    {statusVisit.total_guests > 1 && ` (${statusVisit.total_guests} orang)`}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Asal Instansi</div>
                  <div className="font-semibold text-slate-900">{statusVisit.institution_name}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Pihak yang Ditemui</div>
                  <div className="font-semibold text-slate-900">
                    {statusVisit.unit_name_snapshot}
                    {statusVisit.target_gtk_name_snapshot &&
                      ` — ${statusVisit.target_gtk_name_snapshot}`}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Keperluan</div>
                  <div className="text-slate-800">{statusVisit.purpose}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Waktu Daftar / Verifikasi</div>
                  <div className="text-xs text-slate-700">
                    Daftar: {formatWibLocal(statusVisit.submitted_at)}
                    {statusVisit.verified_at && (
                      <div>
                        Verifikasi: {formatWibLocal(statusVisit.verified_at)}
                        {statusVisit.verified_by_name && (
                          <span className="text-slate-500"> ({statusVisit.verified_by_name})</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Waktu Check-Out</div>
                  <div className="text-xs text-slate-700">
                    {formatWibLocal(statusVisit.checked_out_at)}
                  </div>
                </div>
              </div>

              {statusVisit.status === 'DITOLAK' && statusVisit.rejection_reason && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-800">
                  <strong>Catatan Petugas:</strong> {statusVisit.rejection_reason}
                </div>
              )}

              {/* Tombol Check-Out Mandiri */}
              {statusVisit.canSelfCheckout && (
                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-600">
                    Sudah selesai berkunjung? Klik tombol di samping untuk mencatat waktu keluar Anda.
                  </p>
                  <button
                    type="button"
                    onClick={handleSelfCheckout}
                    disabled={checkingOut}
                    className="inline-flex items-center gap-2 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-bold px-4 py-2.5 rounded-xl"
                  >
                    {checkingOut ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <LogOut className="w-4 h-4" />
                    )}
                    Check-Out Mandiri (Selesai)
                  </button>
                </div>
              )}

              {/* Form Rating & Kesan/Pesan */}
              {statusVisit.canSubmitFeedback && (
                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">
                    Beri Rating & Kesan/Pesan Layanan
                  </h3>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRating(star)}
                        className="p-1 focus:outline-none"
                        aria-label={`Beri ${star} bintang`}
                      >
                        <Star
                          className={`w-7 h-7 transition ${
                            star <= rating
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-slate-300 hover:text-amber-300'
                          }`}
                        />
                      </button>
                    ))}
                    <span className="ml-2 text-xs font-semibold text-slate-600">
                      {rating} / 5
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    placeholder="Tulis kesan, pesan, atau saran untuk layanan kami (opsional)..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900"
                  />

                  {!showFeedbackConfirm ? (
                    <button
                      type="button"
                      onClick={() => setShowFeedbackConfirm(true)}
                      className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl"
                    >
                      Lanjut Kirim Ulasan
                    </button>
                  ) : (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-3">
                      <p className="text-xs font-bold text-emerald-900">
                        Konfirmasi Tampilan Identitas pada Ulasan Publik
                      </p>
                      <p className="text-xs text-slate-700">
                        Pilih bagaimana identitas Anda ditampilkan apabila ulasan ini ditayangkan di
                        halaman publik:
                      </p>
                      <div className="space-y-2 text-xs">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="feedbackIdentity"
                            checked={!feedbackAnonymous}
                            onChange={() => setFeedbackAnonymous(false)}
                          />
                          <span>
                            Tampilkan <strong>{statusVisit.guest_name}</strong> —{' '}
                            {statusVisit.institution_name}
                          </span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="feedbackIdentity"
                            checked={feedbackAnonymous}
                            onChange={() => setFeedbackAnonymous(true)}
                          />
                          <span>
                            Tampilkan sebagai <strong>Tamu Anonim</strong>
                          </span>
                        </label>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleConfirmSubmitFeedback}
                          disabled={submittingFeedback}
                          className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2 rounded-xl"
                        >
                          {submittingFeedback && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Konfirmasi & Kirim
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowFeedbackConfirm(false)}
                          className="text-xs font-semibold text-slate-600 hover:text-slate-800 px-3 py-2"
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {statusVisit.rating !== null && (
                <div className="pt-3 border-t border-slate-200 text-xs text-slate-600">
                  <strong>Ulasan Anda:</strong> {statusVisit.rating}/5 bintang
                  {statusVisit.feedback_text ? ` — "${statusVisit.feedback_text}"` : ''}{' '}
                  ({statusVisit.feedback_is_anonymous ? 'Anonim' : 'Nama & Instansi'})
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Statistik Kunjungan Fisik & Informasi Layanan */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Statistik Kunjungan Fisik */}
        <div className="lg:col-span-2 rounded-3xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-sm space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Statistik Kunjungan Fisik Terverifikasi
              </h2>
              <p className="text-xs text-slate-500">
                Menampilkan jumlah kunjungan langsung ke madrasah yang telah diverifikasi petugas.
              </p>
            </div>
            {config.stats.averageRating !== null && (
              <div className="inline-flex items-center gap-1.5 bg-amber-50 border border-amber-200 text-amber-800 px-3 py-1.5 rounded-xl text-xs font-bold">
                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                {config.stats.averageRating} / 5 ({config.stats.ratingCount})
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-emerald-50/70 border border-emerald-100 p-3.5">
              <div className="text-[11px] font-semibold text-emerald-700">Hari Ini</div>
              <div className="text-xl font-extrabold text-slate-900 mt-1">
                {config.stats.todayVisits}
              </div>
              <div className="text-[11px] text-slate-600">{config.stats.todayPeople} orang</div>
            </div>
            <div className="rounded-2xl bg-sky-50/70 border border-sky-100 p-3.5">
              <div className="text-[11px] font-semibold text-sky-700">Bulan Ini</div>
              <div className="text-xl font-extrabold text-slate-900 mt-1">
                {config.stats.monthVisits}
              </div>
              <div className="text-[11px] text-slate-600">{config.stats.monthPeople} orang</div>
            </div>
            <div className="rounded-2xl bg-indigo-50/70 border border-indigo-100 p-3.5">
              <div className="text-[11px] font-semibold text-indigo-700">Tahun Ini</div>
              <div className="text-xl font-extrabold text-slate-900 mt-1">
                {config.stats.yearVisits}
              </div>
              <div className="text-[11px] text-slate-600">{config.stats.yearPeople} orang</div>
            </div>
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5">
              <div className="text-[11px] font-semibold text-slate-600">Total Tercatat</div>
              <div className="text-xl font-extrabold text-slate-900 mt-1">
                {config.stats.totalVisits}
              </div>
              <div className="text-[11px] text-slate-600">{config.stats.totalPeople} orang</div>
            </div>
          </div>

          {config.stats.categoryBreakdown.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="text-xs font-bold text-slate-700">Berdasarkan Kategori Tamu</div>
              <div className="flex flex-wrap gap-2">
                {config.stats.categoryBreakdown.map((c) => (
                  <span
                    key={c.name}
                    className="inline-flex items-center gap-1.5 text-xs bg-slate-100 text-slate-700 px-3 py-1 rounded-full"
                  >
                    <span className="font-semibold">{c.name}:</span>
                    <span>
                      {c.visits} ({c.people} org)
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Kesan & Pesan Publik (bila diaktifkan oleh Admin) */}
          {config.settings.show_public_feedback && config.publicFeedbacks.length > 0 && (
            <div className="space-y-2.5 pt-3 border-t border-slate-100">
              <div className="text-xs font-bold text-slate-700">Kesan & Pesan Tamu Terbaru</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {config.publicFeedbacks.slice(0, 6).map((fb) => (
                  <div
                    key={fb.id}
                    className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {fb.displayName}
                        {fb.displayInstitution && (
                          <span className="font-normal text-slate-500">
                            {' '}
                            — {fb.displayInstitution}
                          </span>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-amber-600 shrink-0">
                        <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                        {fb.rating}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">
                      &ldquo;{fb.feedbackText}&rdquo;
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Jam Layanan & Tata Tertib */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-sm space-y-5">
          <div className="space-y-2.5">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-emerald-600" />
              Jadwal Layanan Buku Tamu (WIB)
            </h2>
            <div className="space-y-1.5 text-xs">
              {['1', '2', '3', '4', '5', '6', '7'].map((dayKey) => {
                const s = config.settings.service_hours_json?.[dayKey];
                return (
                  <div
                    key={dayKey}
                    className="flex items-center justify-between py-1 border-b border-slate-100 last:border-0"
                  >
                    <span className="font-medium text-slate-700">{DAY_LABELS_ID[dayKey]}</span>
                    <span className={s?.enabled ? 'text-emerald-700 font-semibold' : 'text-slate-400'}>
                      {s?.enabled ? `${s.open} – ${s.close} WIB` : 'Tutup'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {config.upcomingClosures.length > 0 && (
            <div className="rounded-2xl bg-amber-50/70 border border-amber-200 p-3 space-y-1.5">
              <div className="text-xs font-bold text-amber-900">Jadwal Tutup Khusus</div>
              {config.upcomingClosures.map((c) => (
                <div key={c.id} className="text-[11px] text-amber-800">
                  <strong>
                    {c.start_date === c.end_date
                      ? c.start_date
                      : `${c.start_date} s.d. ${c.end_date}`}
                  </strong>
                  : {c.reason}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Info className="w-4 h-4 text-emerald-600" />
              Tata Tertib Tamu
            </h3>
            <p className="text-xs text-slate-600 whitespace-pre-line leading-relaxed">
              {config.settings.guest_rules_text}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
