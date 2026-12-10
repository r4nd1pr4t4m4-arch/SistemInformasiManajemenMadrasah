'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CodeBoxInput } from '@/components/ui/code-box-input';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  FileUp,
  History,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  PlusCircle,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  canUserApproveTte,
  canUserManageTtePassphrase,
  canUserRevokeMultiSignerTte,
  DEFAULT_TTE_STAMP_CONFIG,
  findMissingSignerIndices,
  getApprovalMethodLabel,
  getSignatoryScopeLabel,
  getTteActionLabel,
  remapPlacementsAfterSignerRemoved,
  type TteApprovalMethod,
  type TteSignatoryScope,
  type TteSignerStatus,
  type TteStampConfig,
  type TteStatus,
} from '@/lib/domain/tte';
import type { AppRole } from '@/types/database';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { PermissionDeniedState, SessionExpiredModal } from '@/components/ui/state-views';
import { TtePdfPlacer } from './tte-pdf-placer';

interface TteDocumentSignerRow {
  id: string;
  tte_document_id: string;
  signer_order: number;
  signatory_scope: TteSignatoryScope;
  signatory_teacher_id: string | null;
  signatory_name: string;
  signatory_title: string;
  signatory_nip: string | null;
  status: TteSignerStatus;
  approved_by_name: string | null;
  approved_at: string | null;
  approval_method: TteApprovalMethod | null;
  rejected_by_name: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
}

interface TteDocumentRow {
  id: string;
  reference_code: string;
  letter_id: string | null;
  source_mode: 'UPLOAD' | 'ARCHIVE';
  sync_to_letters: boolean;
  letter_number: string;
  letter_date: string;
  subject: string;
  category: string;
  counterparty: string | null;
  summary: string | null;
  signatory_scope: TteSignatoryScope;
  signatory_teacher_id: string | null;
  signatory_name: string;
  signatory_title: string;
  signatory_nip: string | null;
  source_pdf_url: string;
  source_pdf_name: string;
  source_pdf_sha256: string;
  page_count: number;
  stamp_config: TteStampConfig;
  allow_public_pdf_download: boolean;
  status: TteStatus;
  signed_pdf_url: string | null;
  signed_pdf_sha256: string | null;
  requested_by: string | null;
  requested_by_name: string | null;
  requested_by_email: string | null;
  requested_at: string;
  request_notes: string | null;
  approved_by: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  approval_method: TteApprovalMethod | null;
  approval_notes: string | null;
  rejected_by_name: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  revoked_by_name: string | null;
  revoked_at: string | null;
  revocation_reason: string | null;
  created_at: string;
  signers?: TteDocumentSignerRow[];
}

interface OfficialOption {
  id: string;
  scope: TteSignatoryScope;
  teacherId: string | null;
  name: string;
  title: string;
  nip: string | null;
  source: string;
}

interface ArchiveLetterOption {
  id: string;
  direction: string;
  category: string;
  letter_number: string;
  letter_date: string;
  subject: string;
  counterparty: string | null;
  summary: string | null;
  file_url: string;
  attachment_name: string | null;
  signatory_name: string | null;
  signatory_title: string | null;
}

interface TteActivityLogRow {
  id: string;
  tte_document_id: string | null;
  reference_code: string | null;
  action: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  actor_roles: string[];
  summary: string;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

interface AuthCapabilities {
  hasPassphrase: boolean;
  hasMfa: boolean;
  hasEmail: boolean;
  maskedEmail: string | null;
}

interface InstitutionInfo {
  name?: string | null;
  short_name?: string | null;
  logo_url?: string | null;
  website_url?: string | null;
}

const MAX_UPLOAD_PDF_BYTES = 10 * 1024 * 1024;
const DOCS_PER_PAGE = 10;
const LOGS_PER_PAGE = 15;

const LETTER_CATEGORIES = [
  { value: 'SURAT_KETERANGAN_AKTIF', label: 'Surat Keterangan Aktif' },
  { value: 'SURAT_MUTASI', label: 'Surat Mutasi / Pindah' },
  { value: 'SURAT_TUGAS', label: 'Surat Tugas' },
  { value: 'SURAT_UNDANGAN', label: 'Surat Undangan' },
  { value: 'SURAT_EDARAN', label: 'Surat Edaran' },
  { value: 'SURAT_KEPUTUSAN', label: 'Surat Keputusan (SK)' },
  { value: 'SURAT_REKOMENDASI', label: 'Surat Rekomendasi' },
  { value: 'SURAT_IZIN', label: 'Surat Izin' },
  { value: 'SURAT_PANGGILAN', label: 'Surat Panggilan' },
  { value: 'SURAT_PENGANTAR', label: 'Surat Pengantar' },
  { value: 'LAINNYA', label: 'Lainnya' },
];

function formatDateTimeWib(raw?: string | null): string {
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return (
    d.toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' WIB'
  );
}

function getActionBadgeTone(action: string): string {
  switch (action) {
    case 'APPROVED_AND_SIGNED':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'SIGNER_APPROVED':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'REVOKED':
    case 'REJECTED':
    case 'APPROVAL_VERIFY_FAILED':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    case 'REQUEST_CREATED':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'VISIBILITY_UPDATED':
    case 'PASSPHRASE_UPDATED':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function StatusBadge({ status }: { status: TteStatus }) {
  switch (status) {
    case 'PENDING_APPROVAL':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 border border-amber-200 whitespace-nowrap">
          <Clock className="w-3 h-3 shrink-0" />
          Menunggu Persetujuan
        </span>
      );
    case 'SIGNED':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 border border-emerald-200 whitespace-nowrap">
          <ShieldCheck className="w-3 h-3 shrink-0" />
          TTE Sah
        </span>
      );
    case 'REJECTED':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200 whitespace-nowrap">
          <XCircle className="w-3 h-3 shrink-0" />
          Ditolak
        </span>
      );
    case 'REVOKED':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-semibold text-rose-800 border border-rose-200 whitespace-nowrap">
          <Ban className="w-3 h-3 shrink-0" />
          Dicabut
        </span>
      );
  }
}

export function TteManagementClient() {
  const [activeTab, setActiveTab] = useState<'queue' | 'create' | 'logs'>('queue');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [documents, setDocuments] = useState<TteDocumentRow[]>([]);
  const [officials, setOfficials] = useState<OfficialOption[]>([]);
  const [archiveLetters, setArchiveLetters] = useState<ArchiveLetterOption[]>([]);
  const [recentLogs, setRecentLogs] = useState<TteActivityLogRow[]>([]);
  const [institution, setInstitution] = useState<InstitutionInfo | null>(null);
  const [authCapabilities, setAuthCapabilities] = useState<AuthCapabilities>({
    hasPassphrase: false,
    hasMfa: false,
    hasEmail: false,
    maskedEmail: null,
  });
  const [userRoles, setUserRoles] = useState<AppRole[]>([]);

  // Filter & pagination Tab 1 (Daftar & Antrean)
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [scopeFilter, setScopeFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [docPage, setDocPage] = useState(1);
  const [copiedRefCode, setCopiedRefCode] = useState<string | null>(null);

  // Filter & pagination Tab 3 (Log Aktivitas)
  const [logActionFilter, setLogActionFilter] = useState<string>('ALL');
  const [logSearchQuery, setLogSearchQuery] = useState('');
  const [logPage, setLogPage] = useState(1);

  // Form Pengajuan TTE Baru
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sourceMode, setSourceMode] = useState<'UPLOAD' | 'ARCHIVE'>('UPLOAD');
  const [selectedArchiveId, setSelectedArchiveId] = useState<string>('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [letterNumber, setLetterNumber] = useState('');
  const [letterDate, setLetterDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('SURAT_KETERANGAN_AKTIF');
  const [counterparty, setCounterparty] = useState('');
  const [requestNotes, setRequestNotes] = useState('');
  const [selectedOfficialIds, setSelectedOfficialIds] = useState<string[]>(['']);
  const [syncToLetters, setSyncToLetters] = useState(true);
  const [allowPublicPdfDownload, setAllowPublicPdfDownload] = useState(false);
  const [stampConfig, setStampConfig] = useState<TteStampConfig>(DEFAULT_TTE_STAMP_CONFIG);
  const [submittingRequest, setSubmittingRequest] = useState(false);

  // Modal Persetujuan (4 Metode Verifikasi + Dukungan Multi-Penandatangan Paralel)
  const [approveTarget, setApproveTarget] = useState<TteDocumentRow | null>(null);
  const [approveSignerId, setApproveSignerId] = useState<string>('');
  const [approveMethod, setApproveMethod] = useState<TteApprovalMethod>('PASSWORD');
  const [approveCredential, setApproveCredential] = useState('');
  const [approveNotes, setApproveNotes] = useState('');
  const [approveAllowPublic, setApproveAllowPublic] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [tteOtpCooldown, setTteOtpCooldown] = useState(0);
  const [otpNotice, setOtpNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [approving, setApproving] = useState(false);
  const [approveModalError, setApproveModalError] = useState<string | null>(null);

  // Modal Tolak
  const [rejectTarget, setRejectTarget] = useState<TteDocumentRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [rejectModalError, setRejectModalError] = useState<string | null>(null);

  // Modal Cabut TTE (Revoke)
  const [revokeTarget, setRevokeTarget] = useState<TteDocumentRow | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);
  const [revokeModalError, setRevokeModalError] = useState<string | null>(null);

  // Modal Passphrase TTE
  const [passphraseModalOpen, setPassphraseModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [savingPassphrase, setSavingPassphrase] = useState(false);
  const [passphraseModalError, setPassphraseModalError] = useState<string | null>(null);

  // Modal Audit Log per Dokumen
  const [auditDocTarget, setAuditDocTarget] = useState<TteDocumentRow | null>(null);
  const [auditDocLogs, setAuditDocLogs] = useState<TteActivityLogRow[]>([]);
  const [loadingAuditDocLogs, setLoadingAuditDocLogs] = useState(false);
  const [auditDocError, setAuditDocError] = useState<string | null>(null);
  const auditAbortRef = useRef<AbortController | null>(null);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const approveModalRef = useRef<HTMLFormElement | null>(null);
  const rejectModalRef = useRef<HTMLFormElement | null>(null);
  const revokeModalRef = useRef<HTMLFormElement | null>(null);
  const passphraseModalRef = useRef<HTMLFormElement | null>(null);
  const auditModalRef = useRef<HTMLDivElement | null>(null);

  // Toggle visibility loading
  const [togglingVisibilityId, setTogglingVisibilityId] = useState<string | null>(null);

  useEffect(() => {
    if (tteOtpCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setTteOtpCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [tteOtpCooldown]);

  const canManagePassphrase = canUserManageTtePassphrase(userRoles);

  useFocusTrap(approveModalRef, Boolean(approveTarget));
  useFocusTrap(rejectModalRef, Boolean(rejectTarget));
  useFocusTrap(revokeModalRef, Boolean(revokeTarget));
  useFocusTrap(passphraseModalRef, Boolean(canManagePassphrase && passphraseModalOpen));
  useFocusTrap(auditModalRef, Boolean(auditDocTarget));

  const isAnyModalOpen = Boolean(
    approveTarget ||
      rejectTarget ||
      revokeTarget ||
      (canManagePassphrase && passphraseModalOpen) ||
      auditDocTarget
  );
  const isModalBusy = approving || rejecting || revoking || savingPassphrase;

  const closeAllModals = useCallback(
    (force = false) => {
      if (!force && isModalBusy) return;
      setApproveTarget(null);
      setApproveCredential('');
      setApproveNotes('');
      setApproveModalError(null);
      setOtpNotice(null);
      setRejectTarget(null);
      setRejectReason('');
      setRejectModalError(null);
      setRevokeTarget(null);
      setRevokeReason('');
      setRevokeModalError(null);
      setPassphraseModalOpen(false);
      setCurrentPassword('');
      setNewPassphrase('');
      setConfirmPassphrase('');
      setPassphraseModalError(null);
      setAuditDocTarget(null);
      auditAbortRef.current?.abort();
    },
    [isModalBusy]
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      refreshAbortRef.current?.abort();
      auditAbortRef.current?.abort();
    };
  }, []);

  // Kunci body scroll & dukung tombol Escape saat modal terbuka
  useEffect(() => {
    if (!isAnyModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeAllModals();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isAnyModalOpen, closeAllModals]);

  // Fungsi fetch tunggal (tanpa duplikasi)
  const applyPayload = useCallback(
    (json: {
      documents?: TteDocumentRow[];
      officials?: OfficialOption[];
      archiveLetters?: ArchiveLetterOption[];
      recentLogs?: TteActivityLogRow[];
      institution?: InstitutionInfo | null;
      authCapabilities?: AuthCapabilities;
      userRoles?: AppRole[];
    }) => {
      setDocuments(json.documents || []);
      setOfficials(json.officials || []);
      setArchiveLetters(json.archiveLetters || []);
      setRecentLogs(json.recentLogs || []);
      setInstitution(json.institution || null);
      if (json.authCapabilities) setAuthCapabilities(json.authCapabilities);
      setUserRoles(json.userRoles || []);

      if (json.officials && json.officials.length > 0) {
        const firstId = json.officials[0].id;
        setSelectedOfficialIds((prev) => {
          const valid = prev.filter((id) => json.officials!.some((o) => o.id === id));
          return valid.length > 0 ? valid : [firstId];
        });
      }
    },
    []
  );

  const refreshData = useCallback(async () => {
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;

    setRefreshing(true);
    try {
      const res = await fetch('/api/layanan/persuratan/tte', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      if (res.status === 403) {
        setAccessDenied(true);
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'Gagal memuat data TTE.');
      }
      setAccessDenied(false);
      applyPayload(json);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memuat data TTE.',
      });
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [applyPayload]);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch('/api/layanan/persuratan/tte', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (res.status === 401) {
          setSessionExpired(true);
          return;
        }
        if (res.status === 403) {
          setAccessDenied(true);
          return;
        }
        const json = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!res.ok) {
          throw new Error(json.error || 'Gagal memuat data TTE.');
        }
        setAccessDenied(false);
        applyPayload(json);
      } catch (err) {
        if (controller.signal.aborted) return;
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Gagal memuat data TTE.',
        });
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [applyPayload]);

  const selectedOfficials = useMemo(
    () =>
      selectedOfficialIds
        .map((id) => officials.find((o) => o.id === id) || null)
        .filter((o): o is OfficialOption => Boolean(o)),
    [officials, selectedOfficialIds]
  );

  const primaryOfficial = selectedOfficials[0] || null;

  const selectedArchiveLetter = useMemo(
    () => archiveLetters.find((l) => l.id === selectedArchiveId) || null,
    [archiveLetters, selectedArchiveId]
  );

  const handleSelectArchiveLetter = (letterId: string) => {
    setSelectedArchiveId(letterId);
    setStampConfig(DEFAULT_TTE_STAMP_CONFIG);
    const found = archiveLetters.find((l) => l.id === letterId);
    if (found) {
      setLetterNumber(found.letter_number || '');
      setLetterDate(found.letter_date || new Date().toISOString().slice(0, 10));
      setSubject(found.subject || '');
      setCategory(found.category || 'LAINNYA');
      setCounterparty(found.counterparty || '');
    }
  };

  const handlePickPdfFile = (file: File | null) => {
    setFileError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setFileError('Format berkas harus berupa file PDF (.pdf).');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    if (file.size > MAX_UPLOAD_PDF_BYTES) {
      setFileError('Ukuran berkas melebihi batas maksimal 10 MB.');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setSelectedFile(file);
    setStampConfig(DEFAULT_TTE_STAMP_CONFIG);
  };

  const handleCopyRef = async (refCode: string) => {
    try {
      await navigator.clipboard.writeText(refCode);
      setCopiedRefCode(refCode);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedRefCode((cur) => (cur === refCode ? null : cur));
      }, 1800);
    } catch {
      // Fallback diabaikan jika browser tidak mengizinkan clipboard
    }
  };

  const stats = useMemo(() => {
    return {
      pending: documents.filter((d) => d.status === 'PENDING_APPROVAL').length,
      signed: documents.filter((d) => d.status === 'SIGNED').length,
      revoked: documents.filter((d) => d.status === 'REVOKED').length,
      rejected: documents.filter((d) => d.status === 'REJECTED').length,
    };
  }, [documents]);

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((d) => {
      if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
      if (scopeFilter !== 'ALL') {
        const scopes =
          d.signers && d.signers.length > 0
            ? d.signers.map((s) => s.signatory_scope)
            : [d.signatory_scope];
        if (!scopes.includes(scopeFilter as TteSignatoryScope)) return false;
      }
      if (q) {
        const hay = [
          d.reference_code,
          d.letter_number,
          d.subject,
          d.signatory_name,
          d.signatory_title,
          d.counterparty,
          ...(d.signers || []).flatMap((s) => [s.signatory_name, s.signatory_title]),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [documents, statusFilter, scopeFilter, searchQuery]);

  const docTotalPages = Math.max(1, Math.ceil(filteredDocuments.length / DOCS_PER_PAGE));
  const safeDocPage = Math.min(docPage, docTotalPages);
  const paginatedDocuments = useMemo(() => {
    const start = (safeDocPage - 1) * DOCS_PER_PAGE;
    return filteredDocuments.slice(start, start + DOCS_PER_PAGE);
  }, [filteredDocuments, safeDocPage]);

  const filteredLogs = useMemo(() => {
    const q = logSearchQuery.trim().toLowerCase();
    return recentLogs.filter((l) => {
      if (logActionFilter !== 'ALL' && l.action !== logActionFilter) return false;
      if (q) {
        const hay = [
          l.reference_code,
          l.actor_name,
          l.actor_email,
          l.summary,
          l.ip_address,
          getTteActionLabel(l.action),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [recentLogs, logActionFilter, logSearchQuery]);

  const logTotalPages = Math.max(1, Math.ceil(filteredLogs.length / LOGS_PER_PAGE));
  const safeLogPage = Math.min(logPage, logTotalPages);
  const paginatedLogs = useMemo(() => {
    const start = (safeLogPage - 1) * LOGS_PER_PAGE;
    return filteredLogs.slice(start, start + LOGS_PER_PAGE);
  }, [filteredLogs, safeLogPage]);

  const hasActiveDocFilters =
    statusFilter !== 'ALL' || scopeFilter !== 'ALL' || searchQuery.trim().length > 0;

  const isApproveFactorUnavailable =
    (approveMethod === 'MFA' && !authCapabilities.hasMfa) ||
    (approveMethod === 'PASSPHRASE' && !authCapabilities.hasPassphrase);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRequest) return;
    setBanner(null);

    if (selectedOfficials.length === 0 || !primaryOfficial) {
      setBanner({
        type: 'error',
        text: 'Pilih minimal satu pejabat penandatangan dari daftar terlebih dahulu.',
      });
      return;
    }
    if (selectedOfficialIds.some((id) => !id)) {
      setBanner({
        type: 'error',
        text: 'Lengkapi pilihan pejabat penandatangan atau hapus baris yang kosong.',
      });
      return;
    }
    if (new Set(selectedOfficialIds).size !== selectedOfficialIds.length) {
      setBanner({
        type: 'error',
        text: 'Pejabat penandatangan yang sama tidak boleh dipilih lebih dari satu kali pada satu dokumen.',
      });
      return;
    }
    if (selectedOfficials.length > 1) {
      const missingSigners = findMissingSignerIndices(stampConfig, selectedOfficials.length);
      if (missingSigners.length > 0) {
        const labels = missingSigners
          .map((i) => `Pejabat #${i + 1} (${selectedOfficials[i]?.name || '-'})`)
          .join(', ');
        setBanner({
          type: 'error',
          text: `Tambahkan minimal 1 titik stempel pada pratinjau PDF untuk: ${labels}.`,
        });
        return;
      }
    }
    if (sourceMode === 'UPLOAD' && !selectedFile) {
      setBanner({ type: 'error', text: 'Unggah file PDF surat terlebih dahulu.' });
      return;
    }
    if (sourceMode === 'ARCHIVE' && !selectedArchiveId) {
      setBanner({ type: 'error', text: 'Pilih surat ber-PDF dari arsip terlebih dahulu.' });
      return;
    }

    setSubmittingRequest(true);
    try {
      const fd = new FormData();
      fd.append('sourceMode', sourceMode);
      if (sourceMode === 'ARCHIVE') {
        fd.append('letterId', selectedArchiveId);
      } else if (selectedFile) {
        fd.append('file', selectedFile);
      }
      fd.append('syncToLetters', String(syncToLetters));
      fd.append('letterNumber', letterNumber.trim());
      fd.append('letterDate', letterDate);
      fd.append('subject', subject.trim());
      fd.append('category', category);
      fd.append('counterparty', counterparty.trim());
      fd.append('requestNotes', requestNotes.trim());
      fd.append('signatoryScope', primaryOfficial.scope);
      if (primaryOfficial.teacherId) {
        fd.append('signatoryTeacherId', primaryOfficial.teacherId);
      }
      fd.append('signatoryName', primaryOfficial.name);
      fd.append('signatoryTitle', primaryOfficial.title);
      if (primaryOfficial.nip) {
        fd.append('signatoryNip', primaryOfficial.nip);
      }
      fd.append(
        'signers',
        JSON.stringify(
          selectedOfficials.map((o) => ({
            signatoryScope: o.scope,
            signatoryTeacherId: o.teacherId || null,
            signatoryName: o.name,
            signatoryTitle: o.title,
            signatoryNip: o.nip || null,
          }))
        )
      );
      fd.append('allowPublicPdfDownload', String(allowPublicPdfDownload));
      fd.append('stampConfig', JSON.stringify(stampConfig));

      const res = await fetch('/api/layanan/persuratan/tte', {
        method: 'POST',
        body: fd,
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'Gagal mengajukan TTE.');
      }

      setBanner({
        type: 'success',
        text: `Pengajuan TTE (${json.document?.reference_code}) berhasil dibuat dan menunggu persetujuan pejabat berwenang.`,
      });
      setSelectedFile(null);
      setFileError(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setSelectedArchiveId('');
      setLetterNumber('');
      setSubject('');
      setCounterparty('');
      setRequestNotes('');
      setSelectedOfficialIds(officials[0]?.id ? [officials[0].id] : ['']);
      setStampConfig(DEFAULT_TTE_STAMP_CONFIG);
      setStatusFilter('ALL');
      setDocPage(1);
      setActiveTab('queue');
      await refreshData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengajukan TTE.',
      });
    } finally {
      setSubmittingRequest(false);
    }
  };

  const openApproveModal = (doc: TteDocumentRow, preferredSignerId?: string) => {
    const eligibleSigners = (doc.signers || []).filter(
      (s) => s.status === 'PENDING' && canUserApproveTte(userRoles, s.signatory_scope)
    );
    const initialSigner =
      (preferredSignerId && eligibleSigners.find((s) => s.id === preferredSignerId)?.id) ||
      eligibleSigners[0]?.id ||
      '';

    setApproveTarget(doc);
    setApproveSignerId(initialSigner);
    setApproveMethod(authCapabilities.hasPassphrase ? 'PASSPHRASE' : 'PASSWORD');
    setApproveCredential('');
    setApproveNotes('');
    setApproveAllowPublic(Boolean(doc.allow_public_pdf_download));
    setOtpNotice(null);
    setApproveModalError(null);
  };

  const handleSendOtp = async () => {
    if (sendingOtp || tteOtpCooldown > 0) return;
    setSendingOtp(true);
    setOtpNotice(null);
    setApproveModalError(null);
    try {
      const res = await fetch('/api/layanan/persuratan/tte/send-otp', { method: 'POST' });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Gagal mengirim OTP.');
      setApproveCredential('');
      setTteOtpCooldown(60);
      setOtpNotice({
        type: 'success',
        text: json.message || 'Kode OTP terkirim ke email Anda (berlaku 10 menit).',
      });
    } catch (err) {
      setOtpNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengirim kode OTP.',
      });
    } finally {
      setSendingOtp(false);
    }
  };

  const handleConfirmApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget || approving || isApproveFactorUnavailable) return;
    if (
      (approveMethod === 'OTP' || approveMethod === 'MFA') &&
      approveCredential.replace(/\D/g, '').length !== 6
    ) {
      setApproveModalError('Masukkan 6 digit kode verifikasi yang valid.');
      return;
    }
    setApproving(true);
    setApproveModalError(null);

    try {
      const res = await fetch(`/api/layanan/persuratan/tte/${approveTarget.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: approveMethod,
          credential: approveCredential,
          approvalNotes: approveNotes.trim() || null,
          allowPublicPdfDownload: approveAllowPublic,
          signerId: approveSignerId || null,
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Gagal menyetujui TTE.');

      setBanner({
        type: 'success',
        text: json.partiallyApproved
          ? `Persetujuan pejabat berhasil dicatat (${json.approvedCount}/${json.totalSigners}). Menunggu pejabat lain menyelesaikan persetujuan sebelum PDF final dibubuhi TTE.`
          : `TTE (${approveTarget.reference_code}) berhasil disetujui seluruh pejabat dan dibubuhkan ke dokumen PDF.`,
      });
      closeAllModals(true);
      await refreshData();
    } catch (err) {
      setApproveModalError(err instanceof Error ? err.message : 'Gagal menyetujui TTE.');
    } finally {
      setApproving(false);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || rejecting) return;
    setRejecting(true);
    setRejectModalError(null);

    try {
      const res = await fetch(`/api/layanan/persuratan/tte/${rejectTarget.id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Gagal menolak pengajuan TTE.');

      setBanner({
        type: 'success',
        text: `Pengajuan TTE (${rejectTarget.reference_code}) telah ditolak.`,
      });
      closeAllModals(true);
      await refreshData();
    } catch (err) {
      setRejectModalError(err instanceof Error ? err.message : 'Gagal menolak pengajuan TTE.');
    } finally {
      setRejecting(false);
    }
  };

  const handleConfirmRevoke = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revokeTarget || revoking) return;
    setRevoking(true);
    setRevokeModalError(null);

    try {
      const res = await fetch(`/api/layanan/persuratan/tte/${revokeTarget.id}/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: revokeReason.trim() }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Gagal mencabut TTE.');

      setBanner({
        type: 'success',
        text: `TTE (${revokeTarget.reference_code}) berhasil dicabut. Hasil scan QR kini berstatus TIDAK BERLAKU.`,
      });
      closeAllModals(true);
      await refreshData();
    } catch (err) {
      setRevokeModalError(err instanceof Error ? err.message : 'Gagal mencabut TTE.');
    } finally {
      setRevoking(false);
    }
  };

  const handleTogglePublicPdf = async (doc: TteDocumentRow) => {
    if (togglingVisibilityId) return;
    setTogglingVisibilityId(doc.id);
    setBanner(null);
    try {
      const res = await fetch('/api/layanan/persuratan/tte', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: doc.id,
          allowPublicPdfDownload: !doc.allow_public_pdf_download,
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Gagal mengubah pengaturan visibilitas.');
      setBanner({
        type: 'success',
        text: `Visibilitas publik PDF (${doc.reference_code}) diperbarui.`,
      });
      await refreshData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengubah pengaturan visibilitas.',
      });
    } finally {
      setTogglingVisibilityId(null);
    }
  };

  const handleSavePassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManagePassphrase || savingPassphrase) return;
    setPassphraseModalError(null);
    if (newPassphrase !== confirmPassphrase) {
      setPassphraseModalError('Konfirmasi Passphrase TTE tidak cocok.');
      return;
    }
    setSavingPassphrase(true);
    try {
      const res = await fetch('/api/layanan/persuratan/tte/passphrase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword,
          newPassphrase,
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Gagal menyimpan Passphrase TTE.');
      setBanner({ type: 'success', text: json.message || 'Passphrase TTE berhasil disimpan.' });
      closeAllModals(true);
      await refreshData();
    } catch (err) {
      setPassphraseModalError(
        err instanceof Error ? err.message : 'Gagal menyimpan Passphrase TTE.'
      );
    } finally {
      setSavingPassphrase(false);
    }
  };

  const openDocumentAuditModal = async (doc: TteDocumentRow) => {
    auditAbortRef.current?.abort();
    const controller = new AbortController();
    auditAbortRef.current = controller;

    setAuditDocTarget(doc);
    setAuditDocLogs([]);
    setAuditDocError(null);
    setLoadingAuditDocLogs(true);
    try {
      const res = await fetch(`/api/layanan/persuratan/tte/logs?documentId=${doc.id}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!res.ok) {
        throw new Error(json.error || 'Gagal memuat riwayat audit dokumen.');
      }
      setAuditDocLogs(json.logs || []);
    } catch (err) {
      if (controller.signal.aborted) return;
      setAuditDocError(
        err instanceof Error ? err.message : 'Gagal memuat riwayat audit dokumen.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setLoadingAuditDocLogs(false);
      }
    }
  };

  const applyQuickStatusFilter = (nextStatus: string) => {
    setActiveTab('queue');
    setStatusFilter((prev) => (prev === nextStatus ? 'ALL' : nextStatus));
    setDocPage(1);
  };

  if (accessDenied) {
    return (
      <>
        <PermissionDeniedState
          title="Akses Layanan TTE Dibatasi"
          description="Peran akun Anda tidak memiliki izin untuk mengakses modul Tanda Tangan Elektronik (TTE) QR Code PDF."
        />
        <SessionExpiredModal
          open={sessionExpired}
          loginHref="/login?next=/portal/layanan/persuratan/tte"
        />
      </>
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6 min-w-0 w-full overflow-x-hidden">
      {/* Header Hero */}
      <section className="rounded-3xl bg-gradient-to-br from-emerald-900 via-emerald-800 to-teal-900 text-white p-5 sm:p-7 shadow-lg">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] sm:text-xs font-semibold text-emerald-100">
              <QrCode className="w-3.5 h-3.5 shrink-0" />
              <span>Tata Usaha &amp; Persuratan — TTE Digital</span>
            </div>
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold tracking-tight leading-snug">
              Tanda Tangan Elektronik (TTE) QR Code PDF
            </h1>
            <p className="text-xs sm:text-sm text-emerald-100/90 max-w-2xl leading-relaxed">
              Unggah PDF surat atau pilih dari arsip, atur posisi blok stempel QR Code secara
              interaktif, setujui dengan verifikasi berlapis, dan pantau seluruh jejak auditnya.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManagePassphrase && (
              <button
                type="button"
                onClick={() => {
                  setPassphraseModalError(null);
                  setCurrentPassword('');
                  setNewPassphrase('');
                  setConfirmPassphrase('');
                  setPassphraseModalOpen(true);
                }}
                className="min-h-[38px] inline-flex items-center gap-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 px-3.5 py-2 text-xs font-semibold text-white transition"
              >
                <KeyRound className="w-4 h-4 shrink-0" />
                <span>
                  {authCapabilities.hasPassphrase ? 'Ubah Passphrase TTE' : 'Atur Passphrase TTE'}
                </span>
              </button>
            )}
            <Link
              href="/verifikasi"
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] inline-flex items-center gap-2 rounded-xl bg-white text-emerald-900 hover:bg-emerald-50 px-3.5 py-2 text-xs font-semibold transition shadow-sm"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Verifikasi Publik</span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            </Link>
            <button
              type="button"
              onClick={() => void refreshData()}
              disabled={refreshing}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-white/10 hover:bg-white/20 px-3 py-2 text-xs font-semibold text-white transition disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 shrink-0 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
          </div>
        </div>

        {/* Kartu Statistik Interaktif (Quick Filter) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 mt-5">
          {(
            [
              {
                key: 'PENDING_APPROVAL',
                label: 'Menunggu Persetujuan',
                value: stats.pending,
              },
              { key: 'SIGNED', label: 'Dokumen TTE Sah', value: stats.signed },
              { key: 'REVOKED', label: 'TTE Dicabut', value: stats.revoked },
              { key: 'REJECTED', label: 'Pengajuan Ditolak', value: stats.rejected },
            ] as const
          ).map((stat) => {
            const isSelected = activeTab === 'queue' && statusFilter === stat.key;
            return (
              <button
                key={stat.key}
                type="button"
                onClick={() => applyQuickStatusFilter(stat.key)}
                className={`text-left rounded-2xl border px-3.5 sm:px-4 py-3 transition ${
                  isSelected
                    ? 'bg-white/20 border-white/50 ring-2 ring-white/30'
                    : 'bg-white/10 border-white/15 hover:bg-white/15'
                }`}
              >
                <p className="text-[11px] text-emerald-100/85 truncate">{stat.label}</p>
                <p className="text-xl sm:text-2xl font-bold mt-0.5 tabular-nums">{stat.value}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Banner Notifikasi Global */}
      {banner && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-2xl border p-3.5 sm:p-4 text-xs sm:text-sm ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            )}
            <p className="leading-relaxed [overflow-wrap:anywhere]">{banner.text}</p>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-black/5 shrink-0"
            aria-label="Tutup notifikasi"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Tab Navigasi Responsif */}
      <div
        role="tablist"
        aria-label="Navigasi Modul TTE"
        className="grid grid-cols-1 sm:flex sm:flex-wrap gap-2 border-b border-slate-200 pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'queue'}
          onClick={() => setActiveTab('queue')}
          className={`min-h-[42px] inline-flex items-center justify-center sm:justify-start gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition ${
            activeTab === 'queue'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <FileCheck2 className="w-4 h-4 shrink-0" />
          <span>Daftar &amp; Antrean TTE</span>
          {stats.pending > 0 && (
            <span className="rounded-full bg-amber-400 text-slate-900 text-[11px] font-bold px-2 py-0.5 tabular-nums">
              {stats.pending}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'create'}
          onClick={() => setActiveTab('create')}
          className={`min-h-[42px] inline-flex items-center justify-center sm:justify-start gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition ${
            activeTab === 'create'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <PlusCircle className="w-4 h-4 shrink-0" />
          <span>Ajukan TTE PDF Baru</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'logs'}
          onClick={() => setActiveTab('logs')}
          className={`min-h-[42px] inline-flex items-center justify-center sm:justify-start gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition ${
            activeTab === 'logs'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <History className="w-4 h-4 shrink-0" />
          <span>Log Aktivitas &amp; Audit</span>
        </button>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: DAFTAR & ANTREAN TTE                                       */}
      {/* ================================================================= */}
      {activeTab === 'queue' && (
        <div className="space-y-4 min-w-0">
          {/* Bar Filter & Pencarian */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 sm:gap-3 bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-sm">
            <div className="relative md:col-span-6">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setDocPage(1);
                }}
                placeholder="Cari kode TTE, nomor surat, perihal, atau penandatangan..."
                className="w-full min-h-[40px] rounded-xl border border-slate-200 pl-9 pr-3 py-2 text-sm focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setDocPage(1);
              }}
              aria-label="Filter Status TTE"
              className="md:col-span-3 min-h-[40px] rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:border-emerald-500 focus:outline-none"
            >
              <option value="ALL">Semua Status</option>
              <option value="PENDING_APPROVAL">Menunggu Persetujuan</option>
              <option value="SIGNED">TTE Sah</option>
              <option value="REVOKED">Dicabut</option>
              <option value="REJECTED">Ditolak</option>
            </select>
            <select
              value={scopeFilter}
              onChange={(e) => {
                setScopeFilter(e.target.value);
                setDocPage(1);
              }}
              aria-label="Filter Pejabat Penandatangan"
              className="md:col-span-3 min-h-[40px] rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:border-emerald-500 focus:outline-none"
            >
              <option value="ALL">Semua Penandatangan</option>
              <option value="KEPALA_LEMBAGA">Kepala Lembaga</option>
              <option value="KEPALA_TU">Kepala TU</option>
              <option value="PEJABAT_LAIN">Pejabat Lainnya</option>
            </select>

            {hasActiveDocFilters && (
              <div className="md:col-span-12 flex items-center justify-between pt-1 text-xs text-slate-500">
                <span>
                  Menampilkan <strong>{filteredDocuments.length}</strong> dari {documents.length}{' '}
                  dokumen
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('ALL');
                    setScopeFilter('ALL');
                    setSearchQuery('');
                    setDocPage(1);
                  }}
                  className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-800 font-semibold"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Filter
                </button>
              </div>
            )}
          </div>

          {loading ? (
            <div className="space-y-3" aria-label="Memuat daftar dokumen TTE">
              {[1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-slate-200 bg-white p-5 animate-pulse space-y-3"
                >
                  <div className="flex gap-2">
                    <div className="h-5 w-28 rounded-lg bg-slate-200" />
                    <div className="h-5 w-32 rounded-full bg-slate-200" />
                  </div>
                  <div className="h-5 w-3/4 rounded bg-slate-200" />
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="h-4 rounded bg-slate-100" />
                    <div className="h-4 rounded bg-slate-100" />
                    <div className="h-4 rounded bg-slate-100" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredDocuments.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 sm:p-12 text-center space-y-2">
              <FileText className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">
                {hasActiveDocFilters
                  ? 'Tidak ada dokumen yang cocok dengan filter'
                  : 'Belum ada dokumen TTE'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {hasActiveDocFilters
                  ? 'Ubah kata kunci pencarian atau reset filter untuk melihat seluruh dokumen TTE.'
                  : 'Klik tab "Ajukan TTE PDF Baru" untuk mengunggah surat PDF atau memilih surat dari arsip.'}
              </p>
              {hasActiveDocFilters ? (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('ALL');
                    setScopeFilter('ALL');
                    setSearchQuery('');
                    setDocPage(1);
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-700"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Filter
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTab('create')}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white"
                >
                  <PlusCircle className="w-4 h-4" />
                  Ajukan TTE Pertama
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {paginatedDocuments.map((doc) => {
                const docSigners = doc.signers || [];
                const isMultiSigner = docSigners.length > 1;
                const approvedSignersCount = docSigners.filter(
                  (s) => s.status === 'APPROVED'
                ).length;
                const eligiblePendingSigners =
                  docSigners.length > 0
                    ? docSigners.filter(
                        (s) =>
                          s.status === 'PENDING' &&
                          canUserApproveTte(userRoles, s.signatory_scope)
                      )
                    : [];
                const canApprove =
                  doc.status === 'PENDING_APPROVAL' &&
                  (docSigners.length > 0
                    ? eligiblePendingSigners.length > 0
                    : canUserApproveTte(userRoles, doc.signatory_scope));
                const allScopes: TteSignatoryScope[] =
                  docSigners.length > 0
                    ? docSigners.map((s) => s.signatory_scope)
                    : [doc.signatory_scope];
                const canRevoke =
                  doc.status === 'SIGNED' &&
                  canUserRevokeMultiSignerTte(userRoles, allScopes);
                const canTogglePublic =
                  doc.status === 'PENDING_APPROVAL' ||
                  (doc.status === 'SIGNED' &&
                    (canUserRevokeMultiSignerTte(userRoles, allScopes) ||
                      allScopes.some((sc) => canUserApproveTte(userRoles, sc))));

                return (
                  <article
                    key={doc.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm hover:border-emerald-200 transition min-w-0"
                  >
                    <div className="flex flex-col gap-4">
                      {/* Header Kartu + Badge */}
                      <div className="space-y-2 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                          <button
                            type="button"
                            onClick={() => void handleCopyRef(doc.reference_code)}
                            title="Salin kode referensi TTE"
                            className="inline-flex items-center gap-1 font-mono text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 rounded-lg transition"
                          >
                            <span>{doc.reference_code}</span>
                            {copiedRefCode === doc.reference_code ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3 text-emerald-600/70" />
                            )}
                          </button>
                          <StatusBadge status={doc.status} />
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                            {isMultiSigner
                              ? `Multi-Penandatangan (${approvedSignersCount}/${docSigners.length} Disetujui)`
                              : getSignatoryScopeLabel(doc.signatory_scope)}
                          </span>
                          {doc.allow_public_pdf_download ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">
                              <Eye className="w-3 h-3 shrink-0" />
                              PDF Publik Aktif
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-50 text-slate-500 border border-slate-200">
                              <EyeOff className="w-3 h-3 shrink-0" />
                              Publik: Metadata Saja
                            </span>
                          )}
                        </div>

                        <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-snug [overflow-wrap:anywhere]">
                          {doc.subject}{' '}
                          <span className="text-xs font-normal text-slate-500">
                            ({doc.letter_number})
                          </span>
                        </h3>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1.5 text-xs text-slate-600 pt-1">
                          <p className="[overflow-wrap:anywhere]">
                            <span className="text-slate-400">Penandatangan:</span>{' '}
                            <strong className="text-slate-800">{doc.signatory_name}</strong> (
                            {doc.signatory_title})
                          </p>
                          <p>
                            <span className="text-slate-400">Tanggal Surat:</span>{' '}
                            <span className="font-medium text-slate-700">{doc.letter_date}</span>
                          </p>
                          <p className="[overflow-wrap:anywhere]">
                            <span className="text-slate-400">Diajukan oleh:</span>{' '}
                            {doc.requested_by_name || '-'} ({formatDateTimeWib(doc.requested_at)})
                          </p>
                          {doc.approved_at && (
                            <p className="text-emerald-700 sm:col-span-2 lg:col-span-3 [overflow-wrap:anywhere]">
                              <span className="text-slate-400">Disetujui oleh:</span>{' '}
                              <strong>{doc.approved_by_name || '-'}</strong> via{' '}
                              {getApprovalMethodLabel(doc.approval_method)} (
                              {formatDateTimeWib(doc.approved_at)})
                            </p>
                          )}
                          {doc.revoked_at && (
                            <p className="text-rose-700 sm:col-span-2 lg:col-span-3 [overflow-wrap:anywhere]">
                              <span className="font-semibold">Dicabut oleh:</span>{' '}
                              {doc.revoked_by_name || '-'} ({formatDateTimeWib(doc.revoked_at)}) —{' '}
                              {doc.revocation_reason}
                            </p>
                          )}
                          {doc.rejected_at && (
                            <p className="text-slate-600 sm:col-span-2 lg:col-span-3 [overflow-wrap:anywhere]">
                              <span className="font-semibold">Ditolak oleh:</span>{' '}
                              {doc.rejected_by_name || '-'} ({formatDateTimeWib(doc.rejected_at)}) —{' '}
                              {doc.rejection_reason}
                            </p>
                          )}
                        </div>

                        {isMultiSigner && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {docSigners.map((s) => (
                              <span
                                key={s.id}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                                  s.status === 'APPROVED'
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                    : s.status === 'REJECTED'
                                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                                      : 'bg-amber-50 border-amber-200 text-amber-800'
                                }`}
                              >
                                {s.status === 'APPROVED' ? (
                                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                                ) : s.status === 'REJECTED' ? (
                                  <XCircle className="w-3 h-3 shrink-0" />
                                ) : (
                                  <Clock className="w-3 h-3 shrink-0" />
                                )}
                                <span>
                                  #{s.signer_order} {s.signatory_name} ({s.signatory_title})
                                </span>
                              </span>
                            ))}
                          </div>
                        )}

                        {doc.signed_pdf_sha256 && (
                          <p className="text-[11px] font-mono text-slate-400 break-all pt-0.5">
                            SHA-256: {doc.signed_pdf_sha256}
                          </p>
                        )}
                      </div>

                      {/* Tombol Aksi */}
                      <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                        <a
                          href={`/api/layanan/persuratan/tte/${doc.id}/file?variant=source`}
                          target="_blank"
                          rel="noreferrer"
                          className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                        >
                          <Eye className="w-3.5 h-3.5 shrink-0" />
                          PDF Asli
                        </a>

                        {doc.status === 'SIGNED' && (
                          <>
                            <a
                              href={`/api/layanan/persuratan/tte/${doc.id}/file?variant=signed&download=1`}
                              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition"
                            >
                              <Download className="w-3.5 h-3.5 shrink-0" />
                              Unduh PDF TTE
                            </a>
                            <Link
                              href={`/verifikasi?type=TTE&ref=${encodeURIComponent(doc.reference_code)}`}
                              target="_blank"
                              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
                            >
                              <QrCode className="w-3.5 h-3.5 shrink-0" />
                              Verifikasi
                            </Link>
                          </>
                        )}

                        {canApprove && (
                          <>
                            <button
                              type="button"
                              onClick={() => openApproveModal(doc)}
                              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              Setujui &amp; Bubuhkan TTE
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectTarget(doc);
                                setRejectReason('');
                                setRejectModalError(null);
                              }}
                              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 text-xs font-semibold text-rose-700 transition"
                            >
                              <XCircle className="w-3.5 h-3.5 shrink-0" />
                              Tolak
                            </button>
                          </>
                        )}

                        {canRevoke && (
                          <button
                            type="button"
                            onClick={() => {
                              setRevokeTarget(doc);
                              setRevokeReason('');
                              setRevokeModalError(null);
                            }}
                            className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 text-xs font-semibold text-rose-700 transition"
                          >
                            <Ban className="w-3.5 h-3.5 shrink-0" />
                            Cabut TTE
                          </button>
                        )}

                        {canTogglePublic && (
                          <button
                            type="button"
                            disabled={togglingVisibilityId === doc.id}
                            onClick={() => void handleTogglePublicPdf(doc)}
                            className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600 transition disabled:opacity-50"
                            title="Ubah izin pratinjau/unduh PDF di halaman /verifikasi"
                          >
                            {togglingVisibilityId === doc.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : doc.allow_public_pdf_download ? (
                              <EyeOff className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Eye className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {doc.allow_public_pdf_download
                                ? 'Sembunyikan PDF Publik'
                                : 'Izinkan PDF Publik'}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void openDocumentAuditModal(doc)}
                          className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 transition"
                        >
                          <History className="w-3.5 h-3.5 shrink-0" />
                          Log Audit
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}

              {/* Pagination Daftar Dokumen */}
              {docTotalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl border border-slate-200 px-4 py-3 text-xs text-slate-600">
                  <span>
                    Halaman <strong>{safeDocPage}</strong> dari <strong>{docTotalPages}</strong> (
                    {filteredDocuments.length} dokumen)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeDocPage <= 1}
                      onClick={() => setDocPage((p) => Math.max(1, p - 1))}
                      className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Sebelumnya
                    </button>
                    <button
                      type="button"
                      disabled={safeDocPage >= docTotalPages}
                      onClick={() => setDocPage((p) => Math.min(docTotalPages, p + 1))}
                      className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                    >
                      Berikutnya
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: AJUKAN TTE BARU                                            */}
      {/* ================================================================= */}
      {activeTab === 'create' && (
        <form
          onSubmit={handleSubmitRequest}
          className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 min-w-0"
        >
          {/* Kolom Kiri: Form Metadata */}
          <div className="xl:col-span-5 space-y-4 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm min-w-0">
            <h2 className="text-base font-bold text-slate-900">
              1. Sumber PDF &amp; Metadata Surat
            </h2>

            {/* Mode Sumber */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setSourceMode('UPLOAD');
                  setFileError(null);
                  setStampConfig((prev) => ({ ...prev, pageNumber: 1 }));
                }}
                className={`min-h-[42px] rounded-xl border px-3 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                  sourceMode === 'UPLOAD'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800 shadow-xs'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <FileUp className="w-4 h-4 shrink-0" />
                <span>Unggah PDF Baru</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSourceMode('ARCHIVE');
                  setFileError(null);
                  setStampConfig((prev) => ({ ...prev, pageNumber: 1 }));
                }}
                className={`min-h-[42px] rounded-xl border px-3 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                  sourceMode === 'ARCHIVE'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800 shadow-xs'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <FileText className="w-4 h-4 shrink-0" />
                <span>Arsip ({archiveLetters.length})</span>
              </button>
            </div>

            {sourceMode === 'UPLOAD' ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  File PDF Surat (Maks. 10 MB) *
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => handlePickPdfFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-emerald-600 file:px-3.5 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-emerald-700 border border-slate-200 rounded-xl p-1.5"
                />
                {fileError && (
                  <p className="text-xs text-rose-600 font-medium mt-1.5 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    {fileError}
                  </p>
                )}
                {selectedFile && !fileError && (
                  <p className="text-[11px] text-emerald-700 mt-1.5 break-all">
                    Terpilih: <strong>{selectedFile.name}</strong> (
                    {(selectedFile.size / 1024).toFixed(1)} KB)
                  </p>
                )}
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Pilih Surat Ber-PDF dari Arsip *
                </label>
                <select
                  value={selectedArchiveId}
                  onChange={(e) => handleSelectArchiveLetter(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">-- Pilih surat dari arsip --</option>
                  {archiveLetters.map((l) => (
                    <option key={l.id} value={l.id}>
                      [{l.letter_date}] {l.letter_number} — {l.subject}
                    </option>
                  ))}
                </select>
                {archiveLetters.length === 0 && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    Belum ada surat di arsip yang memiliki lampiran PDF. Gunakan mode Unggah PDF
                    Baru.
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nomor Surat *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={letterNumber}
                  onChange={(e) => setLetterNumber(e.target.value)}
                  placeholder="Contoh: 045/MA/XII/2026"
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tanggal Surat *
                </label>
                <input
                  type="date"
                  required
                  value={letterDate}
                  onChange={(e) => setLetterDate(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Perihal Surat *
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Contoh: Surat Keterangan Aktif Belajar"
                className="w-full min-h-[40px] rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:border-emerald-500 focus:outline-none"
                >
                  {LETTER_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tujuan / Pihak Terkait
                </label>
                <input
                  type="text"
                  value={counterparty}
                  onChange={(e) => setCounterparty(e.target.value)}
                  placeholder="Opsional (mis. Orang Tua / Instansi)"
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Pilihan Pejabat Penandatangan (1 atau Multi-Penandatangan Paralel) */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-emerald-600" />
                  <span>
                    Pejabat Penandatangan ({selectedOfficialIds.length} Pejabat) *
                  </span>
                </label>
                {selectedOfficialIds.length < 6 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedOfficialIds((prev) => [
                        ...prev,
                        officials.find((o) => !prev.includes(o.id))?.id || '',
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 transition"
                  >
                    <PlusCircle className="w-3 h-3" />
                    Tambah Pejabat
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {selectedOfficialIds.map((officialId, idx) => {
                  const chosenObj = officials.find((o) => o.id === officialId) || null;
                  return (
                    <div key={idx} className="space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-bold text-slate-500 w-7 shrink-0">
                          P{idx + 1}
                        </span>
                        <select
                          required
                          value={officialId}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedOfficialIds((prev) =>
                              prev.map((item, i) => (i === idx ? val : item))
                            );
                          }}
                          className="flex-1 min-w-0 min-h-[40px] rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:border-emerald-500 focus:outline-none"
                        >
                          <option value="">-- Pilih Pejabat #{idx + 1} --</option>
                          {(
                            ['KEPALA_LEMBAGA', 'KEPALA_TU', 'PEJABAT_LAIN'] as TteSignatoryScope[]
                          ).map((scope) => {
                            const group = officials.filter((o) => o.scope === scope);
                            if (group.length === 0) return null;
                            return (
                              <optgroup key={scope} label={getSignatoryScopeLabel(scope)}>
                                {group.map((o) => (
                                  <option key={o.id} value={o.id}>
                                    {o.name} — {o.title}
                                  </option>
                                ))}
                              </optgroup>
                            );
                          })}
                        </select>
                        {selectedOfficialIds.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const nextCount = selectedOfficialIds.length - 1;
                              setSelectedOfficialIds((prev) => prev.filter((_, i) => i !== idx));
                              setStampConfig((prev) =>
                                remapPlacementsAfterSignerRemoved(prev, idx, nextCount)
                              );
                            }}
                            aria-label={`Hapus pejabat #${idx + 1}`}
                            className="min-h-[40px] min-w-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 transition"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      {chosenObj && (
                        <p className="text-[10px] text-slate-500 pl-8">
                          Persetujuan:{' '}
                          <strong className="text-slate-700">
                            {chosenObj.scope === 'KEPALA_LEMBAGA'
                              ? 'Kepala Lembaga / Superadmin'
                              : chosenObj.scope === 'KEPALA_TU'
                                ? 'Kepala TU / Superadmin'
                                : 'Superadmin / Kepala Lembaga / Kepala TU'}
                          </strong>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {selectedOfficialIds.length > 1 && (
                <p className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 leading-relaxed">
                  <strong>Mode Multi-Penandatangan Paralel:</strong> Setiap pejabat dapat
                  menyetujui slotnya secara bebas urutan. PDF final baru dibubuhi semua stempel TTE
                  setelah seluruh pejabat menyetujui.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Catatan Pengajuan (Opsional)
              </label>
              <textarea
                rows={2}
                value={requestNotes}
                onChange={(e) => setRequestNotes(e.target.value)}
                placeholder="Catatan singkat untuk pejabat penyetuju..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {/* Opsi Arsip & Visibilitas Publik */}
            <div className="space-y-3 rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs">
              {sourceMode === 'UPLOAD' && (
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncToLetters}
                    onChange={(e) => setSyncToLetters(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>
                    <strong className="text-slate-800">
                      Sekaligus simpan ke Arsip Surat Keluar (letters)
                    </strong>
                    <span className="block text-slate-500 mt-0.5">
                      Otomatis mencatat surat ini ke buku agenda arsip saat TTE disetujui.
                    </span>
                  </span>
                </label>
              )}

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowPublicPdfDownload}
                  onChange={(e) => setAllowPublicPdfDownload(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>
                  <strong className="text-slate-800">
                    Izinkan publik melihat &amp; mengunduh PDF di halaman /verifikasi
                  </strong>
                  <span className="block text-slate-500 mt-0.5">
                    Jika tidak dicentang, halaman verifikasi hanya menampilkan metadata surat &amp;
                    uji keaslian SHA-256 (lebih privat).
                  </span>
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submittingRequest}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-3 text-sm font-semibold text-white shadow-sm transition"
            >
              {submittingRequest ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Menyimpan Pengajuan TTE...
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  Kirim Pengajuan Persetujuan TTE
                </>
              )}
            </button>
          </div>

          {/* Kolom Kanan: Preview PDF & Drag-Drop Stempel */}
          <div className="xl:col-span-7 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3 min-w-0">
            <h2 className="text-base font-bold text-slate-900">
              2. Atur Posisi &amp; Ukuran Blok Stempel TTE di PDF
            </h2>
            <TtePdfPlacer
              file={sourceMode === 'UPLOAD' ? selectedFile : null}
              pdfUrl={
                sourceMode === 'ARCHIVE' && selectedArchiveLetter
                  ? `/api/layanan/persuratan/attachment?id=${encodeURIComponent(selectedArchiveLetter.id)}&type=letter`
                  : null
              }
              stampConfig={stampConfig}
              onChange={setStampConfig}
              signatoryName={primaryOfficial?.name || ''}
              signatoryTitle={primaryOfficial?.title || ''}
              signers={selectedOfficials.map((o) => ({ name: o.name, title: o.title }))}
              institutionName={institution?.name || institution?.short_name || 'SiM-M'}
              institutionLogoUrl={institution?.logo_url || null}
            />
          </div>
        </form>
      )}

      {/* ================================================================= */}
      {/* TAB 3: LOG AKTIVITAS & AUDIT TTE                                  */}
      {/* ================================================================= */}
      {activeTab === 'logs' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden min-w-0">
          <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Log Aktivitas &amp; Audit TTE ({filteredLogs.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Jejak audit permanen setiap pengajuan, persetujuan, penolakan, pencabutan, dan
                aktivitas TTE lainnya.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto">
              <div className="relative flex-1 sm:w-60">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={logSearchQuery}
                  onChange={(e) => {
                    setLogSearchQuery(e.target.value);
                    setLogPage(1);
                  }}
                  placeholder="Cari aktor, ref TTE, aktivitas..."
                  className="w-full min-h-[38px] rounded-xl border border-slate-200 pl-9 pr-3 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <select
                value={logActionFilter}
                onChange={(e) => {
                  setLogActionFilter(e.target.value);
                  setLogPage(1);
                }}
                aria-label="Filter Jenis Aktivitas Audit"
                className="min-h-[38px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs bg-white font-medium focus:border-emerald-500 focus:outline-none"
              >
                <option value="ALL">Semua Aktivitas</option>
                <option value="REQUEST_CREATED">Pengajuan TTE Dibuat</option>
                <option value="SIGNER_APPROVED">Sebagian Pejabat Menyetujui</option>
                <option value="APPROVED_AND_SIGNED">Disetujui &amp; TTE Dibubuhkan</option>
                <option value="REJECTED">Pengajuan Ditolak</option>
                <option value="REVOKED">TTE Dicabut</option>
                <option value="APPROVAL_VERIFY_FAILED">Verifikasi Gagal</option>
                <option value="VISIBILITY_UPDATED">Visibilitas Publik Diubah</option>
                <option value="PASSPHRASE_UPDATED">Passphrase Diperbarui</option>
                <option value="SIGNED_PDF_DOWNLOADED">Unduhan PDF (Portal)</option>
                <option value="PUBLIC_PDF_DOWNLOADED">Unduhan PDF (Publik)</option>
              </select>
            </div>
          </div>

          {paginatedLogs.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400">
              Belum ada log aktivitas yang sesuai dengan filter.
            </div>
          ) : (
            <>
              {/* Mobile View: Stacked Cards (0 horizontal overflow) */}
              <div className="md:hidden divide-y divide-slate-100">
                {paginatedLogs.map((log) => (
                  <div key={log.id} className="p-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span
                        className={`inline-flex rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${getActionBadgeTone(log.action)}`}
                      >
                        {getTteActionLabel(log.action)}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {formatDateTimeWib(log.created_at)}
                      </span>
                    </div>
                    <p className="text-slate-800 leading-relaxed [overflow-wrap:anywhere]">
                      {log.summary}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      <span>
                        Aktor: <strong className="text-slate-700">{log.actor_name || '-'}</strong>
                      </span>
                      {log.reference_code && (
                        <span className="font-mono font-semibold text-emerald-700">
                          {log.reference_code}
                        </span>
                      )}
                      {log.ip_address && <span className="font-mono">IP: {log.ip_address}</span>}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop View: Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-semibold whitespace-nowrap">Waktu (WIB)</th>
                      <th className="px-4 py-3 font-semibold">Aktor</th>
                      <th className="px-4 py-3 font-semibold whitespace-nowrap">Aksi</th>
                      <th className="px-4 py-3 font-semibold whitespace-nowrap">Ref TTE</th>
                      <th className="px-4 py-3 font-semibold">Ringkasan Aktivitas</th>
                      <th className="px-4 py-3 font-semibold whitespace-nowrap">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginatedLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                          {formatDateTimeWib(log.created_at)}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-800">{log.actor_name || '-'}</p>
                          <p className="text-[11px] text-slate-400">
                            {(log.actor_roles || []).join(', ')}
                          </p>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex rounded-lg border px-2 py-0.5 font-semibold ${getActionBadgeTone(log.action)}`}
                          >
                            {getTteActionLabel(log.action)}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-emerald-700 whitespace-nowrap">
                          {log.reference_code || '-'}
                        </td>
                        <td className="px-4 py-3 text-slate-700 max-w-md [overflow-wrap:anywhere]">
                          {log.summary}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {log.ip_address || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination Log */}
              {logTotalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-xs text-slate-600 bg-slate-50/50">
                  <span>
                    Halaman <strong>{safeLogPage}</strong> dari <strong>{logTotalPages}</strong> (
                    {filteredLogs.length} catatan)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeLogPage <= 1}
                      onClick={() => setLogPage((p) => Math.max(1, p - 1))}
                      className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Sebelumnya
                    </button>
                    <button
                      type="button"
                      disabled={safeLogPage >= logTotalPages}
                      onClick={() => setLogPage((p) => Math.min(logTotalPages, p + 1))}
                      className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                    >
                      Berikutnya
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL PERSETUJUAN TTE (4 METODE VERIFIKASI)                       */}
      {/* ================================================================= */}
      {approveTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-approve-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !approving) closeAllModals();
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <form
            ref={approveModalRef}
            onSubmit={handleConfirmApprove}
            className="w-full max-w-lg rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden max-h-[90dvh] flex flex-col my-auto"
          >
            <div className="px-5 sm:px-6 py-4 bg-emerald-50 border-b border-emerald-100 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                <h3
                  id="modal-approve-title"
                  className="text-base font-bold text-emerald-950 truncate"
                >
                  Setujui &amp; Bubuhkan TTE
                </h3>
              </div>
              <button
                type="button"
                disabled={approving}
                onClick={() => closeAllModals()}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-black/5 transition disabled:opacity-50"
                aria-label="Tutup modal persetujuan TTE"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto">
              {approveModalError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <p className="[overflow-wrap:anywhere]">{approveModalError}</p>
                </div>
              )}

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1">
                <p className="font-mono font-bold text-emerald-700">
                  {approveTarget.reference_code}
                </p>
                <p className="font-semibold text-slate-900 [overflow-wrap:anywhere]">
                  {approveTarget.subject}
                </p>
                <p className="text-slate-600 [overflow-wrap:anywhere]">
                  No. Surat: <strong>{approveTarget.letter_number}</strong> • Tanggal:{' '}
                  {approveTarget.letter_date}
                </p>
                {approveTarget.signers && approveTarget.signers.length > 1 ? (
                  <div className="pt-1 space-y-1">
                    <p className="text-slate-500 font-medium">Daftar Penandatangan:</p>
                    <div className="flex flex-wrap gap-1">
                      {approveTarget.signers.map((s) => (
                        <span
                          key={s.id}
                          className={`max-w-full inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] [overflow-wrap:anywhere] ${
                            s.status === 'APPROVED'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          #{s.signer_order} {s.signatory_name} ({s.signatory_title}) —{' '}
                          {s.status === 'APPROVED' ? 'Disetujui' : 'Menunggu'}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-600 [overflow-wrap:anywhere]">
                    Penandatangan: <strong>{approveTarget.signatory_name}</strong> (
                    {approveTarget.signatory_title})
                  </p>
                )}
              </div>

              {/* Pemilih Slot Pejabat (jika dokumen multi-penandatangan) */}
              {approveTarget.signers && approveTarget.signers.length > 1 && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Slot Pejabat yang Anda Setujui *
                  </label>
                  <select
                    required
                    value={approveSignerId}
                    onChange={(e) => setApproveSignerId(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-emerald-300 bg-emerald-50/50 px-3 py-2 text-xs font-semibold text-emerald-950 focus:border-emerald-500 focus:outline-none"
                  >
                    {approveTarget.signers
                      .filter(
                        (s) =>
                          s.status === 'PENDING' &&
                          canUserApproveTte(userRoles, s.signatory_scope)
                      )
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          #{s.signer_order} {s.signatory_name} — {s.signatory_title}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {/* Pilih Metode Verifikasi Tambahan */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Pilih Metode Verifikasi Identitas *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'PASSWORD', label: 'Kata Sandi Akun', icon: Lock },
                      { id: 'OTP', label: 'Kode OTP Email', icon: Mail },
                      { id: 'MFA', label: 'Kode MFA (TOTP)', icon: Smartphone },
                      { id: 'PASSPHRASE', label: 'Passphrase TTE', icon: KeyRound },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = approveMethod === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setApproveMethod(item.id);
                          setApproveCredential('');
                          setApproveModalError(null);
                        }}
                        className={`min-h-[40px] flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                          active
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-900 shadow-xs'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Input kredensial sesuai metode */}
              <div className="space-y-2">
                {approveMethod === 'OTP' && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-900">
                    <span className="[overflow-wrap:anywhere] min-w-0">
                      OTP akan dikirim ke:{' '}
                      <strong>{authCapabilities.maskedEmail || 'Email akun Anda'}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={sendingOtp || tteOtpCooldown > 0}
                      onClick={() => void handleSendOtp()}
                      className="w-full sm:w-auto min-h-[36px] shrink-0 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white px-3 py-1.5 font-semibold transition"
                    >
                      {sendingOtp
                        ? 'Mengirim...'
                        : tteOtpCooldown > 0
                          ? `Kirim Ulang (${tteOtpCooldown}d)`
                          : 'Kirim OTP'}
                    </button>
                  </div>
                )}

                {otpNotice && approveMethod === 'OTP' && (
                  <p
                    className={`text-xs font-medium ${
                      otpNotice.type === 'success' ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {otpNotice.text}
                  </p>
                )}

                {approveMethod === 'MFA' && !authCapabilities.hasMfa && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 leading-relaxed">
                    MFA (Authenticator) belum aktif di akun Anda. Aktifkan di{' '}
                    <Link href="/portal/akun/mfa" className="underline font-semibold">
                      Pengaturan MFA
                    </Link>{' '}
                    atau pilih metode verifikasi lain.
                  </p>
                )}

                {approveMethod === 'PASSPHRASE' && !authCapabilities.hasPassphrase && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 leading-relaxed">
                    Passphrase TTE belum diatur. Klik tombol &ldquo;Atur Passphrase TTE&rdquo; di
                    bagian atas halaman terlebih dahulu atau pilih metode lain.
                  </p>
                )}

                <label
                  htmlFor={approveMethod === 'OTP' || approveMethod === 'MFA' ? 'tte-approve-code' : undefined}
                  className="block text-xs font-semibold text-slate-700"
                >
                  {approveMethod === 'PASSWORD'
                    ? 'Masukkan Kata Sandi Akun Anda'
                    : approveMethod === 'OTP'
                      ? 'Masukkan 6 Digit Kode OTP Email'
                      : approveMethod === 'MFA'
                        ? 'Masukkan 6 Digit Kode Authenticator (MFA)'
                        : 'Masukkan Passphrase TTE Anda'}
                </label>
                {approveMethod === 'OTP' || approveMethod === 'MFA' ? (
                  <CodeBoxInput
                    id="tte-approve-code"
                    value={approveCredential}
                    onChange={(val) => {
                      setApproveCredential(val);
                      if (val.length > 0 && approveModalError) setApproveModalError(null);
                    }}
                    disabled={isApproveFactorUnavailable || approving}
                    required
                    invalid={Boolean(approveModalError)}
                    align="start"
                    size="md"
                    ariaLabel={
                      approveMethod === 'OTP'
                        ? 'Kode OTP Email 6 digit'
                        : 'Kode Authenticator MFA 6 digit'
                    }
                  />
                ) : (
                  <input
                    type="password"
                    required
                    disabled={isApproveFactorUnavailable}
                    value={approveCredential}
                    onChange={(e) => setApproveCredential(e.target.value)}
                    placeholder="Masukkan kredensial rahasia..."
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                  />
                )}
              </div>

              <label className="flex items-start gap-2.5 text-xs cursor-pointer rounded-xl bg-slate-50 border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={approveAllowPublic}
                  onChange={(e) => setApproveAllowPublic(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600"
                />
                <span className="text-slate-700 leading-relaxed">
                  Izinkan publik melihat &amp; mengunduh PDF hasil TTE di halaman{' '}
                  <code>/verifikasi</code>
                </span>
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Catatan Persetujuan (Opsional)
                </label>
                <input
                  type="text"
                  value={approveNotes}
                  onChange={(e) => setApproveNotes(e.target.value)}
                  placeholder="Contoh: Disetujui sesuai draf final"
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="px-5 sm:px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={approving}
                onClick={() => closeAllModals()}
                className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={
                  approving ||
                  isApproveFactorUnavailable ||
                  (approveMethod === 'OTP' || approveMethod === 'MFA'
                    ? approveCredential.replace(/\D/g, '').length !== 6
                    : !approveCredential.trim())
                }
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white transition"
              >
                {approving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Memverifikasi &amp; Membubuhkan TTE...
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    Verifikasi &amp; Bubuhkan TTE
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL TOLAK PENGAJUAN                                             */}
      {/* ================================================================= */}
      {rejectTarget && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="modal-reject-title"
          aria-describedby="modal-reject-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget && !rejecting) closeAllModals();
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <form
            ref={rejectModalRef}
            onSubmit={handleConfirmReject}
            className="w-full max-w-md rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden max-h-[90dvh] flex flex-col my-auto"
          >
            <div className="px-5 sm:px-6 py-4 bg-rose-50 border-b border-rose-100 flex items-center justify-between shrink-0">
              <h3 id="modal-reject-title" className="text-base font-bold text-rose-900">
                Tolak Pengajuan TTE
              </h3>
              <button
                type="button"
                disabled={rejecting}
                onClick={() => closeAllModals()}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-black/5 transition disabled:opacity-50"
                aria-label="Tutup modal tolak pengajuan"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 sm:p-6 space-y-3 overflow-y-auto">
              {rejectModalError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <p className="[overflow-wrap:anywhere]">{rejectModalError}</p>
                </div>
              )}
              <p id="modal-reject-desc" className="text-xs text-slate-600 [overflow-wrap:anywhere]">
                Surat: <strong>{rejectTarget.letter_number}</strong> — {rejectTarget.subject}
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Alasan Penolakan (Min. 5 karakter) *
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Jelaskan alasan penolakan agar admin dapat merevisi surat..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="px-5 sm:px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={rejecting}
                onClick={() => closeAllModals()}
                className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={rejecting}
                className="min-h-[44px] sm:min-h-[38px] rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white transition"
              >
                {rejecting ? 'Memproses...' : 'Tolak Pengajuan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL CABUT TTE (REVOKE)                                          */}
      {/* ================================================================= */}
      {revokeTarget && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="modal-revoke-title"
          aria-describedby="modal-revoke-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget && !revoking) closeAllModals();
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <form
            ref={revokeModalRef}
            onSubmit={handleConfirmRevoke}
            className="w-full max-w-md rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden max-h-[90dvh] flex flex-col my-auto"
          >
            <div className="px-5 sm:px-6 py-4 bg-rose-50 border-b border-rose-100 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 text-rose-900">
                <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0" />
                <h3 id="modal-revoke-title" className="text-base font-bold">
                  Cabut TTE Dokumen
                </h3>
              </div>
              <button
                type="button"
                disabled={revoking}
                onClick={() => closeAllModals()}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-black/5 transition disabled:opacity-50"
                aria-label="Tutup modal cabut TTE"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 sm:p-6 space-y-3 overflow-y-auto">
              {revokeModalError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <p className="[overflow-wrap:anywhere]">{revokeModalError}</p>
                </div>
              )}
              <p
                id="modal-revoke-desc"
                className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl p-3 leading-relaxed"
              >
                Pencabutan bersifat permanen. Saat QR Code dokumen{' '}
                <strong>{revokeTarget.reference_code}</strong> dipindai, halaman verifikasi akan
                langsung menampilkan status <strong>DOKUMEN DICABUT / TIDAK BERLAKU</strong>.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Alasan Pencabutan (Min. 5 karakter) *
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={revokeReason}
                  onChange={(e) => setRevokeReason(e.target.value)}
                  placeholder="Contoh: Terdapat revisi nomor surat / kesalahan redaksi..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="px-5 sm:px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={revoking}
                onClick={() => closeAllModals()}
                className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={revoking}
                className="min-h-[44px] sm:min-h-[38px] rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white transition"
              >
                {revoking ? 'Mencabut...' : 'Cabut TTE Permanen'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL PENGATURAN PASSPHRASE TTE                                   */}
      {/* ================================================================= */}
      {canManagePassphrase && passphraseModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-passphrase-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingPassphrase) closeAllModals();
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <form
            ref={passphraseModalRef}
            onSubmit={handleSavePassphrase}
            className="w-full max-w-md rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden max-h-[90dvh] flex flex-col my-auto"
          >
            <div className="px-5 sm:px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-emerald-600 shrink-0" />
                <h3 id="modal-passphrase-title" className="text-base font-bold text-slate-900">
                  {authCapabilities.hasPassphrase ? 'Ubah Passphrase TTE' : 'Atur Passphrase TTE'}
                </h3>
              </div>
              <button
                type="button"
                disabled={savingPassphrase}
                onClick={() => closeAllModals()}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-black/5 transition disabled:opacity-50"
                aria-label="Tutup modal passphrase TTE"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 sm:p-6 space-y-3 overflow-y-auto">
              {passphraseModalError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <p className="[overflow-wrap:anywhere]">{passphraseModalError}</p>
                </div>
              )}
              <p className="text-xs text-slate-600 leading-relaxed">
                Passphrase TTE adalah sandi rahasia khusus untuk mempercepat konfirmasi pembubuhan
                TTE. Disimpan terenkripsi (scrypt hash) di server.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kata Sandi Akun Saat Ini *
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Passphrase TTE Baru (Min. 6 karakter) *
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  maxLength={64}
                  value={newPassphrase}
                  onChange={(e) => setNewPassphrase(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ulangi Passphrase TTE Baru *
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  maxLength={64}
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="px-5 sm:px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={savingPassphrase}
                onClick={() => closeAllModals()}
                className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingPassphrase}
                className="min-h-[44px] sm:min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white transition"
              >
                {savingPassphrase ? 'Menyimpan...' : 'Simpan Passphrase'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL LOG AUDIT PER DOKUMEN                                       */}
      {/* ================================================================= */}
      {auditDocTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-audit-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              closeAllModals();
            }
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={auditModalRef}
            className="w-full max-w-2xl rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden max-h-[90dvh] flex flex-col my-auto"
          >
            <div className="px-5 sm:px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3
                  id="modal-audit-title"
                  className="text-base font-bold text-slate-900 truncate"
                >
                  Jejak Audit — {auditDocTarget.reference_code}
                </h3>
                <p className="text-xs text-slate-500 [overflow-wrap:anywhere] mt-0.5">
                  {auditDocTarget.letter_number} • {auditDocTarget.subject}
                </p>
              </div>
              <button
                type="button"
                onClick={() => closeAllModals()}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-black/5 shrink-0 transition"
                aria-label="Tutup modal log audit"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 sm:p-6 overflow-y-auto space-y-3">
              {loadingAuditDocLogs ? (
                <div className="flex items-center justify-center py-10 text-slate-500 gap-2 text-xs">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                  Memuat riwayat audit dokumen...
                </div>
              ) : auditDocError ? (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <p>{auditDocError}</p>
                </div>
              ) : auditDocLogs.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  Belum ada catatan log untuk dokumen ini.
                </p>
              ) : (
                auditDocLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex rounded-lg border px-2 py-0.5 text-[11px] font-bold ${getActionBadgeTone(log.action)}`}
                      >
                        {getTteActionLabel(log.action)}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {formatDateTimeWib(log.created_at)}
                      </span>
                    </div>
                    <p className="text-slate-800 leading-relaxed [overflow-wrap:anywhere]">
                      {log.summary}
                    </p>
                    <p className="text-[11px] text-slate-500 [overflow-wrap:anywhere]">
                      Aktor: <strong className="text-slate-700">{log.actor_name || '-'}</strong>{' '}
                      {log.actor_email ? `(${log.actor_email})` : ''} • Role:{' '}
                      {(log.actor_roles || []).join(', ') || '-'}
                      {log.ip_address ? ` • IP: ${log.ip_address}` : ''}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <SessionExpiredModal
        open={sessionExpired}
        loginHref="/login?next=/portal/layanan/persuratan/tte"
      />
    </div>
  );
}
