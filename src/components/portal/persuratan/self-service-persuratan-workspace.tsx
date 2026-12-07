'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  ExternalLink,
  FileCheck2,
  FileText,
  GraduationCap,
  Inbox,
  Loader2,
  LogIn,
  Paperclip,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Upload,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { PERMISSIONS, hasRolePermission } from '@/lib/auth/rbac';
import { PermissionDeniedState } from '@/components/ui/state-views';
import type { AppRole } from '@/types/database';
import {
  extractLinkedStudent,
  formatLetterCategoryLabel,
  type InstitutionInfoForLetter,
  type LetterCategory,
  type LetterRecord,
} from '@/lib/domain/persuratan-agenda-pdf';
import { generateOfficialLetterPdf } from '@/lib/domain/official-letter-pdf';

export interface LetterDispositionRow {
  id: string;
  letter_id: string;
  assigned_to_teacher_id: string;
  assigned_by_name: string | null;
  instruction: string;
  notes: string | null;
  priority: string;
  due_date: string | null;
  status: 'DITERUSKAN' | 'DIBACA' | 'DITINDAKLANJUTI' | 'SELESAI';
  completion_notes: string | null;
  completed_at: string | null;
  created_at: string;
  letter?: LetterRecord | LetterRecord[] | null;
  assignee?: {
    id: string;
    full_name: string;
    nip?: string | null;
  } | null;
}

export interface LetterRequestRow {
  id: string;
  request_number: string;
  requester_role: string;
  requester_name: string;
  category: LetterCategory | string;
  subject: string;
  purpose: string;
  counterparty: string | null;
  student_id: string | null;
  teacher_id: string | null;
  leave_type: 'SAKIT' | 'IZIN' | 'DISPENSASI' | null;
  leave_start_date: string | null;
  leave_end_date: string | null;
  attachment_url: string | null;
  attachment_name: string | null;
  status: 'DIAJUKAN' | 'DIVERIFIKASI_TU' | 'DISETUJUI' | 'DITOLAK';
  reviewer_notes: string | null;
  reviewed_at: string | null;
  issued_letter_id: string | null;
  created_at: string;
  student?: {
    id: string;
    full_name: string;
    nis?: string | null;
    nisn?: string | null;
  } | null;
  teacher?: {
    id: string;
    full_name: string;
    nip?: string | null;
  } | null;
  issued_letter?: LetterRecord | LetterRecord[] | null;
}

interface ChildIdentity {
  id: string;
  full_name: string;
  nis?: string | null;
  nisn?: string | null;
}

interface SelfServicePersuratanProps {
  scope: 'siswa' | 'orang-tua' | 'gtk';
  title: string;
  subtitle: string;
}

const SCOPE_CATEGORIES: Record<
  'siswa' | 'orang-tua' | 'gtk',
  ReadonlyArray<{ value: LetterCategory; label: string; defaultSubject: string }>
> = {
  siswa: [
    {
      value: 'SURAT_KETERANGAN_AKTIF',
      label: 'Surat Keterangan Siswa Aktif',
      defaultSubject: 'Permohonan Surat Keterangan Siswa Aktif',
    },
    {
      value: 'SURAT_REKOMENDASI',
      label: 'Surat Rekomendasi Lomba / Beasiswa / PTN',
      defaultSubject: 'Permohonan Surat Rekomendasi Mengikuti Kegiatan / Beasiswa',
    },
    {
      value: 'SURAT_IZIN',
      label: 'Surat Izin Tidak Masuk / Dispensasi Kegiatan',
      defaultSubject: 'Permohonan Izin / Dispensasi Kehadiran Siswa',
    },
    {
      value: 'SURAT_PENGANTAR',
      label: 'Surat Pengantar Administrasi',
      defaultSubject: 'Permohonan Surat Pengantar Administrasi Siswa',
    },
  ],
  'orang-tua': [
    {
      value: 'SURAT_IZIN',
      label: 'Surat Izin Anak Sakit / Keperluan Keluarga (Terhubung Absensi)',
      defaultSubject: 'Surat Izin Tidak Masuk Sekolah Anak',
    },
    {
      value: 'SURAT_KETERANGAN_AKTIF',
      label: 'Surat Keterangan Siswa Aktif Anak (Tunjangan/BPJS/Beasiswa)',
      defaultSubject: 'Permohonan Surat Keterangan Siswa Aktif Anak',
    },
    {
      value: 'SURAT_MUTASI',
      label: 'Permohonan Surat Keterangan Pindah / Mutasi Sekolah',
      defaultSubject: 'Permohonan Surat Keterangan Pindah / Mutasi Anak',
    },
    {
      value: 'SURAT_REKOMENDASI',
      label: 'Surat Rekomendasi Anak',
      defaultSubject: 'Permohonan Surat Rekomendasi Anak',
    },
  ],
  gtk: [
    {
      value: 'SURAT_TUGAS',
      label: 'Permohonan Surat Tugas Dinas / MGMP / Pelatihan / Pendamping Lomba',
      defaultSubject: 'Permohonan Surat Tugas Mengikuti Kegiatan Dinas',
    },
    {
      value: 'SURAT_REKOMENDASI',
      label: 'Surat Rekomendasi / Keterangan Aktif Mengajar GTK',
      defaultSubject: 'Permohonan Surat Keterangan / Rekomendasi GTK',
    },
    {
      value: 'SURAT_IZIN',
      label: 'Surat Permohonan Izin / Cuti GTK',
      defaultSubject: 'Permohonan Izin Tidak Melaksanakan Tugas GTK',
    },
    {
      value: 'SURAT_PENGANTAR',
      label: 'Surat Pengantar Berkas Kepegawaian / Kemenag',
      defaultSubject: 'Permohonan Surat Pengantar Dokumen Kepegawaian',
    },
  ],
};

function getTodayIso(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatReadableDate(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const raw = String(dateStr).slice(0, 10);
  const d = new Date(`${raw}T00:00:00`);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function extractIssuedLetter(req: LetterRequestRow): LetterRecord | null {
  if (!req.issued_letter) return null;
  return Array.isArray(req.issued_letter) ? req.issued_letter[0] || null : req.issued_letter;
}

const PAGE_SIZE = 8;
const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

class ApiAuthError extends Error {
  status: 401 | 403;
  constructor(status: 401 | 403, message: string) {
    super(message);
    this.name = 'ApiAuthError';
    this.status = status;
  }
}

function canAccessPersuratanScope(
  scope: 'siswa' | 'orang-tua' | 'gtk',
  roles: readonly AppRole[]
): boolean {
  if (roles.length === 0) return false;
  switch (scope) {
    case 'siswa':
      return roles.includes('SISWA') || roles.includes('SUPERADMIN');
    case 'orang-tua':
      return roles.includes('ORANG_TUA') || roles.includes('SUPERADMIN');
    case 'gtk':
      return hasRolePermission(roles, PERMISSIONS.GTK_PERSONAL_VIEW);
    default:
      return false;
  }
}

export function SelfServicePersuratanWorkspace({
  scope,
  title,
  subtitle,
}: SelfServicePersuratanProps) {
  const pathname = usePathname() || `/portal/${scope}/persuratan`;
  const { user: sessionUser, roles: sessionRoles, loading: sessionLoading } = usePortalSession();
  const isClientScopeAuthorized =
    sessionLoading || !sessionUser || canAccessPersuratanScope(scope, sessionRoles);
  const categoryOptions = SCOPE_CATEGORIES[scope];
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<'UNAUTHENTICATED' | 'FORBIDDEN' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dispModalRef = useRef<HTMLDivElement | null>(null);
  const detailModalRef = useRef<HTMLDivElement | null>(null);
  const dispBackdropDownRef = useRef(false);
  const detailBackdropDownRef = useRef(false);
  const loadAbortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const submittingRef = useRef(false);
  const uploadingRef = useRef(false);
  const downloadingRef = useRef(false);
  const updatingDispRef = useRef(false);

  const [requests, setRequests] = useState<LetterRequestRow[]>([]);
  const [myLetters, setMyLetters] = useState<LetterRecord[]>([]);
  const [myDispositions, setMyDispositions] = useState<LetterDispositionRow[]>([]);
  const [updatingDispId, setUpdatingDispId] = useState<string | null>(null);
  const [completeDispModal, setCompleteDispModal] = useState<{
    disp: LetterDispositionRow;
    notes: string;
  } | null>(null);
  const [detailModal, setDetailModal] = useState<
    | { type: 'request'; item: LetterRequestRow }
    | { type: 'letter'; item: LetterRecord }
    | null
  >(null);
  const [children, setChildren] = useState<ChildIdentity[]>([]);
  const [studentIdentity, setStudentIdentity] = useState<ChildIdentity | null>(null);
  const [teacherIdentity, setTeacherIdentity] = useState<{ id: string; full_name: string } | null>(
    null
  );
  const [institution, setInstitution] = useState<InstitutionInfoForLetter | null>(null);

  // Filter & Pagination States
  const [dispStatusFilter, setDispStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SELESAI'>('ALL');
  const [dispPage, setDispPage] = useState(1);
  const [reqStatusFilter, setReqStatusFilter] = useState<
    'ALL' | 'PENDING' | 'DISETUJUI' | 'DITOLAK'
  >('ALL');
  const [reqSearch, setReqSearch] = useState('');
  const [reqPage, setReqPage] = useState(1);
  const [inboxSearch, setInboxSearch] = useState('');
  const [inboxPage, setInboxPage] = useState(1);

  const [form, setForm] = useState(() => ({
    category: categoryOptions[0].value,
    subject: categoryOptions[0].defaultSubject,
    purpose: '',
    counterparty: '',
    student_id: '',
    leave_type: 'SAKIT' as 'SAKIT' | 'IZIN' | 'DISPENSASI',
    leave_start_date: getTodayIso(),
    leave_end_date: getTodayIso(),
    attachment_url: '',
    attachment_name: '',
  }));

  useFocusTrap(dispModalRef, Boolean(completeDispModal));
  useFocusTrap(detailModalRef, Boolean(detailModal));

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ type, message });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 5000);
  }, []);

  const handleAuthResponseStatus = useCallback(
    (status: number, fallbackMessage?: string): boolean => {
      if (status === 401) {
        clearPortalSessionCache();
        setAuthError('UNAUTHENTICATED');
        setCompleteDispModal(null);
        setDetailModal(null);
        showToast(
          fallbackMessage || 'Sesi login Anda telah berakhir. Silakan masuk kembali.',
          'error'
        );
        return true;
      }
      if (status === 403) {
        showToast(
          fallbackMessage || 'Anda tidak memiliki hak akses untuk melakukan aksi ini.',
          'error'
        );
        return true;
      }
      return false;
    },
    [showToast]
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      loadAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!completeDispModal && !detailModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (completeDispModal) {
        if (!updatingDispRef.current) {
          e.preventDefault();
          e.stopPropagation();
          setCompleteDispModal(null);
        }
        return;
      }
      if (detailModal) {
        e.preventDefault();
        e.stopPropagation();
        setDetailModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [completeDispModal, detailModal]);

  const fetchSelfServiceData = useCallback(
    async (signal?: AbortSignal) => {
      const [res, dispRes] = await Promise.all([
        fetch('/api/layanan/persuratan/permohonan?scope=personal', {
          cache: 'no-store',
          signal,
        }),
        scope === 'gtk'
          ? fetch('/api/layanan/persuratan/disposisi?scope=personal', {
              cache: 'no-store',
              signal,
            })
          : Promise.resolve(null),
      ]);
      const data = await res.json().catch(() => null);
      const dispData = dispRes ? await dispRes.json().catch(() => null) : null;

      if (res.status === 401 || dispRes?.status === 401) {
        throw new ApiAuthError(
          401,
          data?.error || 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
        );
      }
      if (res.status === 403) {
        throw new ApiAuthError(
          403,
          data?.error || 'Anda tidak memiliki izin mengakses layanan persuratan ini.'
        );
      }
      if (!res.ok || !data) {
        throw new Error(data?.error || 'Gagal memuat data layanan persuratan.');
      }
      return { data, dispData };
    },
    [scope]
  );

  const applySelfServiceData = useCallback(
    (payload: Awaited<ReturnType<typeof fetchSelfServiceData>>) => {
      const { data, dispData } = payload;
      setRequests((data.requests || []) as LetterRequestRow[]);
      setMyLetters((data.myLetters || []) as LetterRecord[]);
      if (dispData?.dispositions) {
        setMyDispositions(dispData.dispositions as LetterDispositionRow[]);
      }
      setInstitution((data.institution || null) as InstitutionInfoForLetter | null);

      const childList = (data.identity?.children || []) as ChildIdentity[];
      setChildren(childList);
      setStudentIdentity((data.identity?.student || null) as ChildIdentity | null);
      setTeacherIdentity(
        (data.identity?.teacher || null) as { id: string; full_name: string } | null
      );

      if (childList.length > 0) {
        setForm((prev) => ({
          ...prev,
          student_id: childList.some((c) => c.id === prev.student_id)
            ? prev.student_id
            : childList[0].id,
        }));
      } else {
        setForm((prev) => (prev.student_id ? { ...prev, student_id: '' } : prev));
      }
      setAuthError(null);
      setLoadError(null);
    },
    []
  );

  const executeLoad = useCallback(
    async (isRefresh: boolean, controller: AbortController, reqSeq: number) => {
      let didTimeout = false;
      const timeoutId = window.setTimeout(() => {
        didTimeout = true;
        controller.abort();
      }, 20_000);
      try {
        const payload = await fetchSelfServiceData(controller.signal);
        if (controller.signal.aborted || reqSeq !== loadSeqRef.current) return;
        applySelfServiceData(payload);
      } catch (err) {
        if (reqSeq !== loadSeqRef.current) return;
        if (controller.signal.aborted) {
          if (didTimeout) {
            const timeoutMsg =
              'Permintaan ke server melebihi batas waktu. Periksa koneksi lalu coba lagi.';
            if (!isRefresh) {
              setLoadError(timeoutMsg);
            } else {
              showToast(timeoutMsg, 'error');
            }
          }
          return;
        }
        if (err instanceof ApiAuthError) {
          if (err.status === 401) clearPortalSessionCache();
          setAuthError(err.status === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN');
          setLoadError(err.message);
          return;
        }
        const errMsg =
          err instanceof Error ? err.message : 'Gagal memuat data layanan persuratan.';
        if (!isRefresh) {
          setLoadError(errMsg);
        } else {
          setLoadError((prev) => {
            if (prev) return errMsg;
            showToast(errMsg, 'error');
            return prev;
          });
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (reqSeq === loadSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [applySelfServiceData, fetchSelfServiceData, showToast]
  );

  const loadData = useCallback(
    async (isRefresh = false) => {
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;
      const reqSeq = ++loadSeqRef.current;

      if (isRefresh) setRefreshing(true);
      await executeLoad(isRefresh, controller, reqSeq);
    },
    [executeLoad]
  );

  useEffect(() => {
    if (sessionLoading || !sessionUser || !isClientScopeAuthorized) return;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const reqSeq = ++loadSeqRef.current;

    void executeLoad(false, controller, reqSeq);
    return () => {
      controller.abort();
    };
  }, [executeLoad, isClientScopeAuthorized, sessionLoading, sessionUser]);

  const handleCategoryChange = (nextCat: LetterCategory) => {
    const found = categoryOptions.find((c) => c.value === nextCat);
    setForm((prev) => ({
      ...prev,
      category: nextCat,
      subject: found?.defaultSubject || prev.subject,
    }));
  };

  const handleUploadSupportingFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || uploadingRef.current) return;

    if (!ALLOWED_UPLOAD_MIMES.has(file.type)) {
      showToast('Format berkas harus PDF, JPG, PNG, atau WEBP.', 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      showToast('Ukuran berkas pendukung maksimal 5 MB.', 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    uploadingRef.current = true;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('category', form.category);

      const res = await fetch('/api/layanan/persuratan/upload', {
        method: 'POST',
        body: fd,
      });
      const data = await res.json().catch(() => null);
      if (handleAuthResponseStatus(res.status, data?.error)) {
        return;
      }
      if (!res.ok || !data?.fileUrl) {
        showToast(data?.error || 'Gagal mengunggah lampiran pendukung.', 'error');
        return;
      }

      setForm((prev) => ({
        ...prev,
        attachment_url: data.fileUrl,
        attachment_name: data.fileName || file.name,
      }));
      showToast(`Lampiran "${file.name}" berhasil diunggah.`, 'success');
    } catch {
      showToast('Gagal mengunggah berkas pendukung.', 'error');
    } finally {
      uploadingRef.current = false;
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleClearAttachment = () => {
    setForm((prev) => ({ ...prev, attachment_url: '', attachment_name: '' }));
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || uploadingRef.current) return;

    const trimmedSubject = form.subject.trim();
    const trimmedPurpose = form.purpose.trim();

    if (trimmedSubject.length < 3) {
      showToast('Perihal permohonan minimal 3 karakter.', 'error');
      return;
    }
    if (trimmedSubject.length > 200) {
      showToast('Perihal permohonan maksimal 200 karakter.', 'error');
      return;
    }
    if (trimmedPurpose.length < 5) {
      showToast('Tuliskan alasan / keperluan pengajuan secara jelas (minimal 5 karakter).', 'error');
      return;
    }
    if (trimmedPurpose.length > 2000) {
      showToast('Alasan / keperluan pengajuan maksimal 2000 karakter.', 'error');
      return;
    }

    const isLeaveRequest = form.category === 'SURAT_IZIN';
    if (isLeaveRequest) {
      if (!form.leave_start_date) {
        showToast('Tanggal mulai izin wajib diisi.', 'error');
        return;
      }
      if (form.leave_end_date && form.leave_end_date < form.leave_start_date) {
        showToast('Tanggal selesai izin tidak boleh lebih awal dari tanggal mulai.', 'error');
        return;
      }
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        category: form.category,
        subject: trimmedSubject,
        purpose: trimmedPurpose,
        counterparty: form.counterparty.trim() || null,
        student_id:
          scope === 'orang-tua'
            ? form.student_id || children[0]?.id || null
            : scope === 'siswa'
              ? studentIdentity?.id || null
              : null,
        teacher_id: scope === 'gtk' ? teacherIdentity?.id || null : null,
        leave_type: isLeaveRequest ? form.leave_type : null,
        leave_start_date: isLeaveRequest ? form.leave_start_date : null,
        leave_end_date: isLeaveRequest ? form.leave_end_date || form.leave_start_date : null,
        attachment_url: form.attachment_url || null,
        attachment_name: form.attachment_name || null,
      };

      const res = await fetch('/api/layanan/persuratan/permohonan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (handleAuthResponseStatus(res.status, data?.error)) {
        return;
      }
      if (!res.ok) {
        showToast(data?.error || 'Gagal mengirim permohonan surat.', 'error');
        return;
      }

      showToast(
        'Permohonan surat berhasil dikirim ke Tata Usaha & Kepala Madrasah.',
        'success'
      );
      const currentCategoryOption = categoryOptions.find((c) => c.value === form.category);
      const todayIso = getTodayIso();
      setForm((prev) => ({
        ...prev,
        subject: currentCategoryOption?.defaultSubject || prev.subject,
        purpose: '',
        counterparty: '',
        leave_type: 'SAKIT',
        leave_start_date: todayIso,
        leave_end_date: todayIso,
        attachment_url: '',
        attachment_name: '',
      }));
      if (fileInputRef.current) fileInputRef.current.value = '';
      setReqStatusFilter('ALL');
      setReqSearch('');
      setReqPage(1);
      await loadData(true);
    } catch {
      showToast('Koneksi terputus saat mengirim permohonan.', 'error');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleDownloadLetterPdf = async (letter: LetterRecord) => {
    if (downloadingRef.current) return;
    downloadingRef.current = true;
    setDownloadingId(letter.id);
    try {
      await generateOfficialLetterPdf({
        letter,
        institution,
      });
      showToast(`Dokumen resmi "${letter.letter_number}" berhasil diunduh.`, 'success');
    } catch {
      showToast('Gagal mengunduh PDF surat resmi.', 'error');
    } finally {
      downloadingRef.current = false;
      setDownloadingId(null);
    }
  };

  const submitDispositionUpdate = async (
    disp: LetterDispositionRow,
    nextStatus: 'DIBACA' | 'DITINDAKLANJUTI' | 'SELESAI',
    completionNotes?: string | null
  ) => {
    if (updatingDispRef.current) return;
    const normalizedNotes =
      nextStatus === 'SELESAI'
        ? (completionNotes || '').trim() || 'Telah ditindaklanjuti sesuai instruksi.'
        : (completionNotes ?? disp.completion_notes);

    updatingDispRef.current = true;
    setUpdatingDispId(disp.id);
    try {
      const res = await fetch('/api/layanan/persuratan/disposisi', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: disp.id,
          status: nextStatus,
          completion_notes: normalizedNotes,
        }),
      });
      const data = await res.json().catch(() => null);
      if (handleAuthResponseStatus(res.status, data?.error)) {
        return;
      }
      if (!res.ok) {
        showToast(data?.error || 'Gagal memperbarui status disposisi.', 'error');
        return;
      }
      setCompleteDispModal(null);
      showToast(`Status disposisi diperbarui menjadi ${nextStatus}.`, 'success');
      await loadData(true);
    } catch {
      showToast('Gagal memperbarui status disposisi.', 'error');
    } finally {
      updatingDispRef.current = false;
      setUpdatingDispId(null);
    }
  };

  const stats = useMemo(() => {
    const pending = requests.filter(
      (r) => r.status === 'DIAJUKAN' || r.status === 'DIVERIFIKASI_TU'
    ).length;
    const approved = requests.filter((r) => r.status === 'DISETUJUI').length;
    const rejected = requests.filter((r) => r.status === 'DITOLAK').length;
    return {
      totalReq: requests.length,
      pending,
      approved,
      rejected,
      inboxCount: myLetters.length,
    };
  }, [myLetters.length, requests]);

  const filteredRequests = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return requests.filter((r) => {
      if (reqStatusFilter === 'PENDING') {
        if (r.status !== 'DIAJUKAN' && r.status !== 'DIVERIFIKASI_TU') return false;
      } else if (reqStatusFilter === 'DISETUJUI') {
        if (r.status !== 'DISETUJUI') return false;
      } else if (reqStatusFilter === 'DITOLAK') {
        if (r.status !== 'DITOLAK') return false;
      }
      if (!q) return true;
      const issued = extractIssuedLetter(r);
      return [
        r.request_number,
        r.subject,
        r.purpose,
        r.counterparty || '',
        r.student?.full_name || '',
        formatLetterCategoryLabel(r.category),
        issued?.letter_number || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [reqSearch, reqStatusFilter, requests]);

  const reqTotalPages = Math.max(1, Math.ceil(filteredRequests.length / PAGE_SIZE));
  const safeReqPage = Math.min(reqPage, reqTotalPages);
  const paginatedRequests = useMemo(() => {
    const start = (safeReqPage - 1) * PAGE_SIZE;
    return filteredRequests.slice(start, start + PAGE_SIZE);
  }, [filteredRequests, safeReqPage]);

  const filteredInbox = useMemo(() => {
    const q = inboxSearch.trim().toLowerCase();
    if (!q) return myLetters;
    return myLetters.filter((l) => {
      const linkedStudent = extractLinkedStudent(l);
      return [
        l.letter_number,
        l.subject,
        l.summary || '',
        formatLetterCategoryLabel(l.category),
        l.letter_date,
        linkedStudent?.full_name || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [inboxSearch, myLetters]);

  const inboxTotalPages = Math.max(1, Math.ceil(filteredInbox.length / PAGE_SIZE));
  const safeInboxPage = Math.min(inboxPage, inboxTotalPages);
  const paginatedInbox = useMemo(() => {
    const start = (safeInboxPage - 1) * PAGE_SIZE;
    return filteredInbox.slice(start, start + PAGE_SIZE);
  }, [filteredInbox, safeInboxPage]);

  const filteredDispositions = useMemo(() => {
    if (scope !== 'gtk') return [];
    if (dispStatusFilter === 'ACTIVE') {
      return myDispositions.filter((d) => d.status !== 'SELESAI');
    }
    if (dispStatusFilter === 'SELESAI') {
      return myDispositions.filter((d) => d.status === 'SELESAI');
    }
    return myDispositions;
  }, [dispStatusFilter, myDispositions, scope]);

  const dispTotalPages = Math.max(1, Math.ceil(filteredDispositions.length / PAGE_SIZE));
  const safeDispPage = Math.min(dispPage, dispTotalPages);
  const paginatedDispositions = useMemo(() => {
    const start = (safeDispPage - 1) * PAGE_SIZE;
    return filteredDispositions.slice(start, start + PAGE_SIZE);
  }, [filteredDispositions, safeDispPage]);

  const isUnauthenticated = !sessionLoading && !sessionUser;
  const effectiveAuthError = isUnauthenticated ? 'UNAUTHENTICATED' : authError;
  const effectiveLoading =
    (loading || sessionLoading) && !isUnauthenticated && isClientScopeAuthorized;

  if (!sessionLoading && !isClientScopeAuthorized) {
    return (
      <div className="py-4">
        <PermissionDeniedState currentRoles={sessionRoles} />
      </div>
    );
  }

  if (effectiveLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="max-w-7xl mx-auto glass-card rounded-3xl p-8 sm:p-12 text-center space-y-3 border border-slate-200/80"
      >
        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white flex items-center justify-center mx-auto shadow-sm">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
        <div className="space-y-1">
          <p className="text-sm sm:text-base font-bold text-slate-900">
            Memuat Layanan Persuratan Digital
          </p>
          <p className="text-xs text-slate-500">
            Menyiapkan formulir pengajuan, pelacakan status surat, dan kotak masuk surat resmi...
          </p>
        </div>
      </div>
    );
  }

  if (effectiveAuthError === 'UNAUTHENTICATED') {
    return (
      <div
        role="alert"
        className="max-w-2xl mx-auto glass-card rounded-3xl p-7 sm:p-10 text-center space-y-4 border border-amber-200/80"
      >
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-base sm:text-lg font-bold text-slate-900">
            Sesi Login Anda Telah Berakhir
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 break-words">
            {loadError ||
              'Demi keamanan akun, silakan masuk kembali untuk melanjutkan layanan persuratan.'}
          </p>
        </div>
        <Link
          href={`/login?next=${encodeURIComponent(pathname)}`}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[40px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
        >
          <LogIn className="w-4 h-4 shrink-0" />
          <span>Masuk Kembali</span>
        </Link>
      </div>
    );
  }

  if (effectiveAuthError === 'FORBIDDEN') {
    return (
      <div
        role="alert"
        className="max-w-2xl mx-auto glass-card rounded-3xl p-7 sm:p-10 text-center space-y-4 border border-rose-200/80"
      >
        <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-base sm:text-lg font-bold text-slate-900">Akses Tidak Diizinkan</h1>
          <p className="text-xs sm:text-sm text-slate-600 break-words">
            {loadError || 'Akun Anda tidak memiliki izin untuk mengakses halaman persuratan ini.'}
          </p>
        </div>
        <Link
          href="/portal"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[40px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500/40"
        >
          <span>Kembali ke Beranda Portal</span>
        </Link>
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        role="alert"
        className="max-w-2xl mx-auto glass-card rounded-3xl p-7 sm:p-10 text-center space-y-4 border border-rose-200/80"
      >
        <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
          <AlertCircle className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-base sm:text-lg font-bold text-slate-900">
            Gagal Memuat Layanan Persuratan
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 break-words">{loadError}</p>
        </div>
        <button
          type="button"
          onClick={() => void loadData(true)}
          disabled={refreshing}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[40px] rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold transition disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Memuat Ulang...' : 'Coba Muat Ulang'}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-5 sm:space-y-6 pb-8 overflow-x-clip">
      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] p-3.5 sm:p-4 rounded-2xl border text-xs font-medium flex items-start justify-between gap-3 shadow-xl backdrop-blur-md transition-all ${
            toast.type === 'error'
              ? 'bg-rose-50/95 border-rose-200 text-rose-950'
              : 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {toast.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
            )}
            <span className="min-w-0 break-words leading-relaxed">{toast.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-1.5 min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
            aria-label="Tutup notifikasi"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header & Ringkasan */}
      <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <FileText className="w-5 h-5 text-emerald-700 shrink-0" />
              <span className="break-words">{title}</span>
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed">{subtitle}</p>
          </div>

          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={refreshing || submitting}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition self-start sm:self-auto shrink-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Menyegarkan...' : 'Segarkan'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
          <button
            type="button"
            aria-pressed={reqStatusFilter === 'ALL'}
            onClick={() => {
              setReqStatusFilter('ALL');
              setReqPage(1);
            }}
            className={`text-left rounded-2xl border p-3.5 min-w-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
              reqStatusFilter === 'ALL'
                ? 'border-slate-900 bg-white ring-2 ring-slate-900/10 shadow-xs'
                : 'border-slate-200/80 bg-white/85 hover:border-slate-300'
            }`}
          >
            <p className="text-[11px] font-medium text-slate-500 truncate">Total Pengajuan Saya</p>
            <p className="text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
              {stats.totalReq}
            </p>
          </button>
          <button
            type="button"
            aria-pressed={reqStatusFilter === 'PENDING'}
            onClick={() => {
              setReqStatusFilter('PENDING');
              setReqPage(1);
            }}
            className={`text-left rounded-2xl border p-3.5 min-w-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 ${
              reqStatusFilter === 'PENDING'
                ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-500/20 shadow-xs'
                : 'border-amber-200/80 bg-amber-50/50 hover:bg-amber-50'
            }`}
          >
            <p className="text-[11px] font-medium text-amber-800 truncate">Sedang Diproses TU</p>
            <p className="text-lg font-extrabold text-amber-900 mt-0.5 tabular-nums">
              {stats.pending}
            </p>
          </button>
          <button
            type="button"
            aria-pressed={reqStatusFilter === 'DISETUJUI'}
            onClick={() => {
              setReqStatusFilter('DISETUJUI');
              setReqPage(1);
            }}
            className={`text-left rounded-2xl border p-3.5 min-w-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
              reqStatusFilter === 'DISETUJUI'
                ? 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500/20 shadow-xs'
                : 'border-emerald-200/80 bg-emerald-50/50 hover:bg-emerald-50'
            }`}
          >
            <p className="text-[11px] font-medium text-emerald-800 truncate">
              Disetujui &amp; Terbit
            </p>
            <p className="text-lg font-extrabold text-emerald-900 mt-0.5 tabular-nums">
              {stats.approved}
            </p>
          </button>
          <button
            type="button"
            onClick={() => {
              document
                .getElementById('kotak-masuk-surat')
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className="text-left rounded-2xl border border-sky-200/80 bg-sky-50/50 hover:bg-sky-50 hover:border-sky-300 p-3.5 min-w-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
          >
            <p className="text-[11px] font-medium text-sky-800 truncate">
              Kotak Masuk Surat &amp; Edaran
            </p>
            <p className="text-lg font-extrabold text-sky-900 mt-0.5 tabular-nums">
              {stats.inboxCount}
            </p>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Form Pengajuan Mandiri */}
        <div className="lg:col-span-5 glass-card rounded-3xl p-4 sm:p-6 space-y-4 min-w-0">
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Send className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Ajukan Permohonan Surat / Izin Baru</span>
            </h2>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Setelah disetujui oleh Tata Usaha / Kepala Madrasah, dokumen PDF resmi ber-Kop &amp; TTE
              QR Code dapat langsung Anda unduh dari halaman ini.
            </p>
          </div>

          <form onSubmit={handleSubmitRequest} className="space-y-3.5">
            {scope === 'orang-tua' && children.length === 0 && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-3 text-[11px] text-amber-900 leading-relaxed">
                <strong>Akun belum terhubung dengan data putra/putri.</strong> Permohonan tetap
                dapat dikirim, namun hubungi Tata Usaha / Operator agar data anak tertaut ke akun
                Anda untuk sinkronisasi izin &amp; surat otomatis.
              </div>
            )}

            {scope === 'siswa' && !studentIdentity && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-3 text-[11px] text-amber-900 leading-relaxed">
                <strong>Akun siswa belum tertaut ke Buku Induk.</strong> Hubungi Tata Usaha /
                Operator agar pengajuan surat otomatis mencantumkan NIS &amp; NISN Anda.
              </div>
            )}

            {scope === 'gtk' && !teacherIdentity && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-3 text-[11px] text-amber-900 leading-relaxed">
                <strong>Akun GTK belum tertaut ke Buku Induk GTK.</strong> Hubungi Tata Usaha /
                Operator agar pengajuan surat tugas dan disposisi surat masuk otomatis tertaut ke
                profil kepegawaian Anda.
              </div>
            )}

            {scope === 'orang-tua' && children.length > 0 && (
              <div className="space-y-1">
                <label
                  htmlFor="ss-student-select"
                  className="block text-[11px] font-semibold text-slate-700"
                >
                  Pilih Anak
                </label>
                <select
                  id="ss-student-select"
                  disabled={submitting}
                  value={form.student_id}
                  onChange={(e) => setForm({ ...form, student_id: e.target.value })}
                  className="w-full min-w-0 min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                >
                  {children.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name} {c.nis ? `(NIS: ${c.nis})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1">
              <label
                htmlFor="ss-category-select"
                className="block text-[11px] font-semibold text-slate-700"
              >
                Jenis Layanan Surat
              </label>
              <select
                id="ss-category-select"
                disabled={submitting}
                value={form.category}
                onChange={(e) => handleCategoryChange(e.target.value as LetterCategory)}
                className="w-full min-w-0 min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              >
                {categoryOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {form.category === 'SURAT_IZIN' && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-2.5">
                <p className="text-[11px] font-bold text-amber-950">
                  Detail Tanggal &amp; Kategori Izin Kehadiran
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="sm:col-span-2 min-w-0">
                    <label
                      htmlFor="ss-leave-type"
                      className="block text-[10px] font-semibold text-slate-700 mb-0.5"
                    >
                      Jenis Izin
                    </label>
                    <select
                      id="ss-leave-type"
                      disabled={submitting}
                      value={form.leave_type}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          leave_type: e.target.value as 'SAKIT' | 'IZIN' | 'DISPENSASI',
                        }))
                      }
                      className="w-full min-w-0 min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                    >
                      <option value="SAKIT">Sakit</option>
                      <option value="IZIN">Izin Keperluan</option>
                      <option value="DISPENSASI">Dispensasi Lomba/Tugas</option>
                    </select>
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="ss-leave-start"
                      className="block text-[10px] font-semibold text-slate-700 mb-0.5"
                    >
                      Mulai Tanggal
                    </label>
                    <input
                      id="ss-leave-start"
                      type="date"
                      required
                      disabled={submitting}
                      value={form.leave_start_date}
                      onChange={(e) => {
                        const nextStart = e.target.value;
                        setForm((prev) => ({
                          ...prev,
                          leave_start_date: nextStart,
                          leave_end_date:
                            prev.leave_end_date && nextStart && prev.leave_end_date < nextStart
                              ? nextStart
                              : prev.leave_end_date,
                        }));
                      }}
                      className="w-full min-w-0 min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-sm sm:text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="ss-leave-end"
                      className="block text-[10px] font-semibold text-slate-700 mb-0.5"
                    >
                      Sampai Tanggal
                    </label>
                    <input
                      id="ss-leave-end"
                      type="date"
                      disabled={submitting}
                      min={form.leave_start_date || undefined}
                      value={form.leave_end_date}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, leave_end_date: e.target.value }))
                      }
                      className="w-full min-w-0 min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-sm sm:text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-1">
              <label
                htmlFor="ss-subject"
                className="block text-[11px] font-semibold text-slate-700"
              >
                Perihal Permohonan
              </label>
              <input
                id="ss-subject"
                type="text"
                required
                minLength={3}
                maxLength={200}
                disabled={submitting}
                value={form.subject}
                onChange={(e) => setForm((prev) => ({ ...prev, subject: e.target.value }))}
                placeholder="Perihal surat yang diajukan"
                className="w-full min-w-0 min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="ss-counterparty"
                className="block text-[11px] font-semibold text-slate-700"
              >
                Instansi Tujuan / Penyelenggara (Opsional)
              </label>
              <input
                id="ss-counterparty"
                type="text"
                maxLength={200}
                disabled={submitting}
                value={form.counterparty}
                onChange={(e) => setForm((prev) => ({ ...prev, counterparty: e.target.value }))}
                placeholder="cth: Panitia Beasiswa PIP / Wali Kelas / Kemenag"
                className="w-full min-w-0 min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="ss-purpose"
                  className="block text-[11px] font-semibold text-slate-700"
                >
                  Alasan / Keperluan Lengkap (min. 5 karakter)
                </label>
                <span
                  className={`text-[10px] tabular-nums ${
                    form.purpose.trim().length < 5 ? 'text-slate-400' : 'text-emerald-700 font-semibold'
                  }`}
                >
                  {form.purpose.trim().length}/2000
                </span>
              </div>
              <textarea
                id="ss-purpose"
                rows={3}
                required
                minLength={5}
                maxLength={2000}
                disabled={submitting}
                value={form.purpose}
                onChange={(e) => setForm((prev) => ({ ...prev, purpose: e.target.value }))}
                placeholder="Jelaskan keperluan surat atau alasan izin secara ringkas dan jelas..."
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
            </div>

            {/* Lampiran Bukti Pendukung (Surat Dokter / Undangan Lomba) */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label
                  htmlFor="ss-attachment-upload"
                  className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5"
                >
                  <Paperclip className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>Lampiran Pendukung (Foto Surat Dokter / Brosur / Undangan)</span>
                </label>
                {form.attachment_url && (
                  <button
                    type="button"
                    disabled={uploading || submitting}
                    onClick={handleClearAttachment}
                    className="min-h-[32px] px-2 rounded-lg text-[11px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50 shrink-0 transition"
                  >
                    Hapus
                  </button>
                )}
              </div>

              <input
                ref={fileInputRef}
                id="ss-attachment-upload"
                type="file"
                accept=".pdf,image/jpeg,image/png,image/webp"
                onChange={handleUploadSupportingFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || submitting}
                aria-busy={uploading || undefined}
                className="w-full sm:w-auto min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition disabled:opacity-60"
              >
                {uploading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 shrink-0" />
                ) : (
                  <Upload className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                )}
                <span>{uploading ? 'Mengunggah...' : 'Unggah Berkas Pendukung (Maks 5 MB)'}</span>
              </button>

              {form.attachment_url && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-[11px] text-emerald-800">
                  <span className="truncate font-medium min-w-0">
                    ✓ Terlampir: {form.attachment_name || 'Berkas Pendukung'}
                  </span>
                  <a
                    href={form.attachment_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline shrink-0"
                  >
                    <span>Lihat</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting || uploading}
              aria-busy={submitting || undefined}
              className="w-full min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Send className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{submitting ? 'Mengirim Permohonan...' : 'Kirim Permohonan Surat'}</span>
            </button>
          </form>
        </div>

        {/* Kolom Kanan: Status Pengajuan & Kotak Masuk Surat Resmi */}
        <div className="lg:col-span-7 space-y-5 sm:space-y-6 min-w-0">
          {/* Kotak Masuk Disposisi Surat Masuk (Khusus GTK) */}
          {scope === 'gtk' && (
            <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                    <Inbox className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Disposisi Surat Masuk untuk Saya ({filteredDispositions.length})</span>
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Instruksi tindak lanjut surat masuk dari Kepala Lembaga / Tata Usaha yang
                    didisposisikan kepada Anda.
                  </p>
                </div>

                {myDispositions.length > 0 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    {(
                      [
                        { key: 'ALL', label: 'Semua' },
                        { key: 'ACTIVE', label: 'Belum Selesai' },
                        { key: 'SELESAI', label: 'Selesai' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        aria-pressed={dispStatusFilter === tab.key}
                        onClick={() => {
                          setDispStatusFilter(tab.key);
                          setDispPage(1);
                        }}
                        className={`min-h-[38px] sm:min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                          dispStatusFilter === tab.key
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {filteredDispositions.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 space-y-2">
                  <p>
                    {myDispositions.length === 0
                      ? 'Belum ada disposisi surat masuk yang ditugaskan kepada Anda.'
                      : 'Tidak ada disposisi surat masuk pada filter status ini.'}
                  </p>
                  {dispStatusFilter !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setDispStatusFilter('ALL')}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline"
                    >
                      Tampilkan semua disposisi
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    {paginatedDispositions.map((d) => {
                      const letterObj = Array.isArray(d.letter) ? d.letter[0] : d.letter;
                      const isUpdating = updatingDispId === d.id;
                      return (
                        <div
                          key={d.id}
                          className="modular-card rounded-2xl p-4 space-y-2.5 text-xs border border-slate-200/80 min-w-0"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap min-w-0">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                  d.status === 'SELESAI'
                                    ? 'bg-emerald-100 text-emerald-900'
                                    : d.status === 'DITINDAKLANJUTI'
                                      ? 'bg-sky-100 text-sky-900'
                                      : 'bg-amber-100 text-amber-900'
                                }`}
                              >
                                {d.status}
                              </span>
                              {d.priority && d.priority !== 'BIASA' && (
                                <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                                  {d.priority}
                                </span>
                              )}
                              <span className="font-mono font-bold text-slate-800 break-all">
                                No. Surat: {letterObj?.letter_number || '-'}
                              </span>
                            </div>
                            {d.due_date && (
                              <span className="text-[11px] font-mono text-rose-700 font-semibold shrink-0">
                                Batas Waktu: {formatReadableDate(d.due_date)}
                              </span>
                            )}
                          </div>

                          <div>
                            <p className="font-bold text-slate-900 text-sm break-words">
                              {letterObj?.subject || 'Surat Masuk'}
                            </p>
                            <p className="text-[11px] text-slate-500 break-words">
                              Pengirim: {letterObj?.counterparty || '-'} • Dari:{' '}
                              {d.assigned_by_name || 'Kepala Lembaga'}
                            </p>
                          </div>

                          <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3 space-y-1 text-[11px] break-words">
                            <p className="font-bold text-amber-950">
                              Instruksi Disposisi: &ldquo;{d.instruction}&rdquo;
                            </p>
                            {d.notes && <p className="text-amber-900">{d.notes}</p>}
                          </div>

                          {d.completion_notes && (
                            <p className="text-[11px] text-emerald-900 bg-emerald-50 rounded-xl px-3 py-2 border border-emerald-200 break-words">
                              <strong>Laporan Tindak Lanjut:</strong> {d.completion_notes}
                            </p>
                          )}

                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-slate-200/70">
                            {letterObj?.file_url ? (
                              <a
                                href={`/api/layanan/persuratan/attachment?id=${encodeURIComponent(d.letter_id)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold w-fit"
                              >
                                <Paperclip className="w-3 h-3 shrink-0" />
                                <span>Buka Scan Surat Masuk</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                Tanpa lampiran berkas scan
                              </span>
                            )}

                            {d.status !== 'SELESAI' && (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {d.status === 'DITERUSKAN' && (
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() => void submitDispositionUpdate(d, 'DIBACA')}
                                    className="inline-flex items-center gap-1 min-h-[38px] sm:min-h-[34px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    {isUpdating && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                                    <span>Tandai Dibaca</span>
                                  </button>
                                )}
                                {d.status !== 'DITINDAKLANJUTI' && (
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() =>
                                      void submitDispositionUpdate(d, 'DITINDAKLANJUTI')
                                    }
                                    className="inline-flex items-center gap-1 min-h-[38px] sm:min-h-[34px] px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    {isUpdating && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                                    <span>Proses Tindak Lanjut</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() =>
                                    setCompleteDispModal({
                                      disp: d,
                                      notes:
                                        d.completion_notes ||
                                        'Telah ditindaklanjuti sesuai instruksi.',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 min-h-[38px] sm:min-h-[34px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>Selesai &amp; Lapor</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {dispTotalPages > 1 && (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70 text-xs text-slate-600">
                      <span>
                        Hal. <strong className="text-slate-900">{safeDispPage}</strong> /{' '}
                        {dispTotalPages}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeDispPage <= 1}
                          onClick={() => setDispPage((p) => Math.max(1, p - 1))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-40"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          <span>Sebelumnya</span>
                        </button>
                        <button
                          type="button"
                          disabled={safeDispPage >= dispTotalPages}
                          onClick={() => setDispPage((p) => Math.min(dispTotalPages, p + 1))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-40"
                        >
                          <span>Berikutnya</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Status Pelacakan Permohonan */}
          <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Pelacakan Status Pengajuan Surat ({filteredRequests.length})
                </h2>
                <p className="text-[11px] text-slate-500">
                  Pantau progres verifikasi TU hingga penerbitan surat resmi ber-QR Code.
                </p>
              </div>

              {requests.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      { key: 'ALL', label: 'Semua', count: stats.totalReq },
                      { key: 'PENDING', label: 'Diproses', count: stats.pending },
                      { key: 'DISETUJUI', label: 'Terbit', count: stats.approved },
                      { key: 'DITOLAK', label: 'Ditolak', count: stats.rejected },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      aria-pressed={reqStatusFilter === tab.key}
                      onClick={() => {
                        setReqStatusFilter(tab.key);
                        setReqPage(1);
                      }}
                      className={`px-3 py-1.5 min-h-[38px] sm:min-h-[34px] rounded-xl text-[11px] font-semibold transition inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                        reqStatusFilter === tab.key
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                          reqStatusFilter === tab.key
                            ? 'bg-white/20 text-white'
                            : 'bg-white/80 text-slate-600'
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {requests.length > 0 && (
              <div className="relative">
                <label htmlFor="ss-req-search" className="sr-only">
                  Cari riwayat pengajuan surat
                </label>
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="ss-req-search"
                  type="text"
                  value={reqSearch}
                  onChange={(e) => {
                    setReqSearch(e.target.value);
                    setReqPage(1);
                  }}
                  placeholder={
                    scope === 'orang-tua'
                      ? 'Cari nomor pengajuan, perihal, nama anak, nomor surat, atau keperluan...'
                      : 'Cari nomor pengajuan, perihal, nomor surat, atau keperluan...'
                  }
                  className="w-full min-w-0 min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-11 py-2 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {reqSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setReqSearch('');
                      setReqPage(1);
                    }}
                    aria-label="Hapus pencarian pengajuan surat"
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {filteredRequests.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 space-y-2">
                <p>
                  {requests.length === 0
                    ? 'Belum ada riwayat permohonan surat yang Anda ajukan.'
                    : 'Tidak ada permohonan surat yang cocok dengan filter atau pencarian ini.'}
                </p>
                {(reqStatusFilter !== 'ALL' || reqSearch.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      setReqStatusFilter('ALL');
                      setReqSearch('');
                      setReqPage(1);
                    }}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
                  >
                    Reset filter &amp; pencarian
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  {paginatedRequests.map((req) => {
                    const issued = extractIssuedLetter(req);
                    return (
                      <div
                        key={req.id}
                        className="modular-card rounded-2xl p-4 space-y-2.5 text-xs border border-slate-200/80 min-w-0"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <span className="font-mono font-bold text-slate-800 break-all">
                              {req.request_number}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                req.status === 'DISETUJUI'
                                  ? 'bg-emerald-100 text-emerald-900'
                                  : req.status === 'DITOLAK'
                                    ? 'bg-rose-100 text-rose-800'
                                    : req.status === 'DIVERIFIKASI_TU'
                                      ? 'bg-sky-100 text-sky-900'
                                      : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {req.status === 'DISETUJUI' ? (
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                              ) : req.status === 'DITOLAK' ? (
                                <XCircle className="w-3 h-3 shrink-0" />
                              ) : (
                                <Clock className="w-3 h-3 shrink-0" />
                              )}
                              <span>{req.status.replace(/_/g, ' ')}</span>
                            </span>
                          </div>

                          <span className="text-[11px] font-mono text-slate-500 shrink-0">
                            {formatReadableDate(req.created_at)}
                          </span>
                        </div>

                        <div>
                          <p className="font-bold text-slate-900 text-sm break-words">
                            {req.subject}
                          </p>
                          <p className="text-[11px] text-slate-500 break-words">
                            {formatLetterCategoryLabel(req.category)}
                            {req.counterparty ? ` • Tujuan: ${req.counterparty}` : ''}
                            {req.leave_start_date
                              ? ` • Izin: ${formatReadableDate(
                                  req.leave_start_date
                                )} s/d ${formatReadableDate(
                                  req.leave_end_date || req.leave_start_date
                                )}`
                              : ''}
                          </p>
                        </div>

                        {req.student?.full_name && scope === 'orang-tua' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 text-[11px] font-medium">
                            <GraduationCap className="w-3 h-3 shrink-0" />
                            <span>{req.student.full_name}</span>
                          </span>
                        )}

                        <p className="text-[11px] text-slate-700 bg-slate-50 rounded-xl px-3 py-2 border border-slate-200/60 break-words line-clamp-3">
                          {req.purpose}
                        </p>

                        {req.reviewer_notes && (
                          <p className="text-[11px] text-emerald-900 bg-emerald-50/70 rounded-xl px-3 py-2 border border-emerald-200 break-words">
                            <strong>Catatan TU / Kepala Lembaga:</strong> {req.reviewer_notes}
                          </p>
                        )}

                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-slate-200/70">
                          <div className="min-w-0">
                            {issued ? (
                              <span className="text-[11px] font-mono font-bold text-emerald-800 break-all">
                                No. Surat Terbit: {issued.letter_number}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {req.status === 'DITOLAK'
                                  ? 'Permohonan belum disetujui'
                                  : 'Menunggu penerbitan nomor surat resmi'}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setDetailModal({ type: 'request', item: req })}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                            >
                              <Eye className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span>Detail</span>
                            </button>

                            {req.attachment_url && (
                              <a
                                href={`/api/layanan/persuratan/attachment?id=${encodeURIComponent(req.id)}&type=request`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40"
                              >
                                <Paperclip className="w-3 h-3 shrink-0" />
                                <span>Lampiran</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            )}

                            {issued && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadLetterPdf(issued)}
                                  disabled={downloadingId === issued.id}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                                >
                                  {downloadingId === issued.id ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                  ) : (
                                    <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                                  )}
                                  <span>Unduh PDF</span>
                                </button>

                                <Link
                                  href={`/verifikasi?ref=${encodeURIComponent(issued.letter_number)}&type=SURAT`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                                >
                                  <QrCode className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                  <span>Verifikasi</span>
                                </Link>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {reqTotalPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 text-xs text-slate-600">
                    <span>
                      Hal. <strong className="text-slate-900">{safeReqPage}</strong> /{' '}
                      {reqTotalPages}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeReqPage <= 1}
                        onClick={() => setReqPage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Sebelumnya</span>
                      </button>
                      <button
                        type="button"
                        disabled={safeReqPage >= reqTotalPages}
                        onClick={() => setReqPage((p) => Math.min(reqTotalPages, p + 1))}
                        className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Kotak Masuk Surat Resmi, Surat Tugas, Panggilan & Surat Edaran */}
          <div id="kotak-masuk-surat" className="glass-card rounded-3xl p-4 sm:p-6 space-y-4 scroll-mt-24">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                  <Inbox className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Kotak Masuk Surat Resmi &amp; Edaran ({filteredInbox.length})</span>
                </h2>
                <p className="text-[11px] text-slate-500">
                  Daftar surat resmi, surat keterangan, surat tugas, panggilan, dan edaran lembaga
                  yang tertaut ke akun Anda.
                </p>
              </div>
            </div>

            {myLetters.length > 0 && (
              <div className="relative">
                <label htmlFor="ss-inbox-search" className="sr-only">
                  Cari kotak masuk surat resmi
                </label>
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="ss-inbox-search"
                  type="text"
                  value={inboxSearch}
                  onChange={(e) => {
                    setInboxSearch(e.target.value);
                    setInboxPage(1);
                  }}
                  placeholder={
                    scope === 'orang-tua'
                      ? 'Cari nomor surat, perihal, nama anak, atau kategori...'
                      : 'Cari nomor surat, perihal, atau kategori...'
                  }
                  className="w-full min-w-0 min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-11 py-2 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {inboxSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setInboxSearch('');
                      setInboxPage(1);
                    }}
                    aria-label="Hapus pencarian kotak masuk"
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {filteredInbox.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 space-y-2">
                <p>
                  {myLetters.length === 0
                    ? 'Belum ada surat resmi atau surat edaran di kotak masuk Anda.'
                    : 'Tidak ada surat yang cocok dengan kata kunci pencarian.'}
                </p>
                {inboxSearch.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setInboxSearch('');
                      setInboxPage(1);
                    }}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
                  >
                    Reset pencarian
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-2.5">
                  {paginatedInbox.map((l) => {
                    const linkedStudent = extractLinkedStudent(l);
                    return (
                      <div
                        key={l.id}
                        className="modular-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs border border-slate-200/80 min-w-0"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                              {formatLetterCategoryLabel(l.category)}
                            </span>
                            {scope === 'orang-tua' && linkedStudent?.full_name && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-semibold">
                                <GraduationCap className="w-3 h-3 shrink-0" />
                                <span>{linkedStudent.full_name}</span>
                              </span>
                            )}
                            <span className="font-mono font-bold text-slate-800 break-all">
                              {l.letter_number}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500">
                              • {formatReadableDate(l.letter_date)}
                            </span>
                          </div>
                          <p className="font-bold text-slate-900 text-sm break-words">{l.subject}</p>
                          {l.summary && (
                            <p className="text-[11px] text-slate-600 line-clamp-2 break-words">
                              {l.summary}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setDetailModal({ type: 'letter', item: l })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                          >
                            <Eye className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span>Detail</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDownloadLetterPdf(l)}
                            disabled={downloadingId === l.id}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                          >
                            {downloadingId === l.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : (
                              <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>Unduh PDF</span>
                          </button>

                          <Link
                            href={`/verifikasi?ref=${encodeURIComponent(l.letter_number)}&type=SURAT`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                          >
                            <QrCode className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            <span>Verifikasi</span>
                          </Link>

                          {l.file_url && (
                            <a
                              href={`/api/layanan/persuratan/attachment?id=${encodeURIComponent(l.id)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40"
                            >
                              <Paperclip className="w-3 h-3 shrink-0" />
                              <span>Lampiran</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {inboxTotalPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 text-xs text-slate-600">
                    <span>
                      Hal. <strong className="text-slate-900">{safeInboxPage}</strong> /{' '}
                      {inboxTotalPages}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeInboxPage <= 1}
                        onClick={() => setInboxPage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Sebelumnya</span>
                      </button>
                      <button
                        type="button"
                        disabled={safeInboxPage >= inboxTotalPages}
                        onClick={() => setInboxPage((p) => Math.min(inboxTotalPages, p + 1))}
                        className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Modal Detail Permohonan / Surat Resmi */}
      {detailModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-detail-surat-title"
          onMouseDown={(e) => {
            detailBackdropDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && detailBackdropDownRef.current) {
              setDetailModal(null);
            }
            detailBackdropDownRef.current = false;
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={detailModalRef}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 mt-auto sm:my-auto"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 shrink-0">
              <div className="space-y-1 min-w-0">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                  <FileText className="w-3 h-3 shrink-0" />
                  <span>
                    {detailModal.type === 'request'
                      ? 'DETAIL PERMOHONAN SURAT'
                      : 'DETAIL SURAT RESMI & EDARAN'}
                  </span>
                </span>
                <h3
                  id="modal-detail-surat-title"
                  className="text-sm sm:text-base font-bold text-slate-900 break-words"
                >
                  {detailModal.item.subject}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailModal(null)}
                className="p-2 min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] inline-flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                aria-label="Tutup modal detail surat"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto px-5 py-4 space-y-3 text-xs flex-1 min-h-0">
              {detailModal.type === 'request' ? (
                (() => {
                  const req = detailModal.item;
                  const issued = extractIssuedLetter(req);
                  return (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            No. Pengajuan
                          </p>
                          <p className="font-mono font-bold text-slate-900 break-all">
                            {req.request_number}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            Status
                          </p>
                          <p className="font-bold text-slate-900">
                            {req.status.replace(/_/g, ' ')}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            Jenis Layanan
                          </p>
                          <p className="font-semibold text-slate-800 break-words">
                            {formatLetterCategoryLabel(req.category)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            Tanggal Diajukan
                          </p>
                          <p className="font-mono text-slate-800">
                            {formatReadableDate(req.created_at)}
                          </p>
                        </div>
                        {scope === 'orang-tua' && req.student?.full_name && (
                          <div className="sm:col-span-2 min-w-0">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                              Nama Putra / Putri
                            </p>
                            <p className="font-semibold text-indigo-900 break-words">
                              {req.student.full_name}
                              {req.student.nis ? ` (NIS: ${req.student.nis})` : ''}
                            </p>
                          </div>
                        )}
                        {req.counterparty && (
                          <div className="sm:col-span-2 min-w-0">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                              Instansi Tujuan / Penyelenggara
                            </p>
                            <p className="text-slate-800 break-words">{req.counterparty}</p>
                          </div>
                        )}
                        {req.leave_start_date && (
                          <div className="sm:col-span-2 min-w-0">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                              Periode Izin ({req.leave_type || 'IZIN'})
                            </p>
                            <p className="font-mono text-slate-800">
                              {formatReadableDate(req.leave_start_date)} s/d{' '}
                              {formatReadableDate(req.leave_end_date || req.leave_start_date)}
                            </p>
                          </div>
                        )}
                        {issued && (
                          <div className="sm:col-span-2 min-w-0">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                              Nomor Surat Resmi Terbit
                            </p>
                            <p className="font-mono font-bold text-emerald-900 break-all">
                              {issued.letter_number}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1">
                        <p className="text-[11px] font-bold text-slate-700">
                          Alasan / Keperluan Lengkap
                        </p>
                        <p className="text-xs text-slate-700 bg-slate-50 rounded-2xl p-3.5 border border-slate-200/80 whitespace-pre-wrap break-words leading-relaxed">
                          {req.purpose}
                        </p>
                      </div>

                      {req.reviewer_notes && (
                        <div className="space-y-1">
                          <p className="text-[11px] font-bold text-emerald-900">
                            Catatan TU / Kepala Lembaga
                          </p>
                          <p className="text-xs text-emerald-950 bg-emerald-50 rounded-2xl p-3.5 border border-emerald-200 whitespace-pre-wrap break-words leading-relaxed">
                            {req.reviewer_notes}
                          </p>
                        </div>
                      )}
                    </>
                  );
                })()
              ) : (
                (() => {
                  const letter = detailModal.item;
                  const linkedStudent = extractLinkedStudent(letter);
                  return (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            Nomor Surat
                          </p>
                          <p className="font-mono font-bold text-slate-900 break-all">
                            {letter.letter_number}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            Tanggal Surat
                          </p>
                          <p className="font-mono text-slate-800">
                            {formatReadableDate(letter.letter_date)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            Kategori
                          </p>
                          <p className="font-semibold text-slate-800 break-words">
                            {formatLetterCategoryLabel(letter.category)}
                          </p>
                        </div>
                        {scope === 'orang-tua' && linkedStudent?.full_name && (
                          <div className="min-w-0">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                              Nama Putra / Putri
                            </p>
                            <p className="font-semibold text-indigo-900 break-words">
                              {linkedStudent.full_name}
                            </p>
                          </div>
                        )}
                        {letter.counterparty && (
                          <div className="min-w-0">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                              Tujuan / Pihak Terkait
                            </p>
                            <p className="text-slate-800 break-words">{letter.counterparty}</p>
                          </div>
                        )}
                      </div>

                      {letter.summary && (
                        <div className="space-y-1">
                          <p className="text-[11px] font-bold text-slate-700">Ringkasan / Isi</p>
                          <p className="text-xs text-slate-700 bg-slate-50 rounded-2xl p-3.5 border border-slate-200/80 whitespace-pre-wrap break-words leading-relaxed">
                            {letter.summary}
                          </p>
                        </div>
                      )}
                    </>
                  );
                })()
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] bg-slate-50/70 shrink-0">
              {detailModal.type === 'request' && detailModal.item.attachment_url && (
                <a
                  href={`/api/layanan/persuratan/attachment?id=${encodeURIComponent(detailModal.item.id)}&type=request`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-semibold"
                >
                  <Paperclip className="w-3.5 h-3.5 shrink-0" />
                  <span>Buka Lampiran</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              )}
              {detailModal.type === 'letter' && detailModal.item.file_url && (
                <a
                  href={`/api/layanan/persuratan/attachment?id=${encodeURIComponent(detailModal.item.id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-semibold"
                >
                  <Paperclip className="w-3.5 h-3.5 shrink-0" />
                  <span>Buka Lampiran</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              )}
              {(() => {
                const targetLetter =
                  detailModal.type === 'letter'
                    ? detailModal.item
                    : extractIssuedLetter(detailModal.item);
                if (!targetLetter) return null;
                return (
                  <>
                    <Link
                      href={`/verifikasi?ref=${encodeURIComponent(targetLetter.letter_number)}&type=SURAT`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                    >
                      <QrCode className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>Verifikasi QR</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => void handleDownloadLetterPdf(targetLetter)}
                      disabled={downloadingId === targetLetter.id}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-50"
                    >
                      {downloadingId === targetLetter.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>Unduh PDF Resmi</span>
                    </button>
                  </>
                );
              })()}
              <button
                type="button"
                onClick={() => setDetailModal(null)}
                className="px-4 py-2 min-h-[38px] rounded-xl bg-slate-200/80 hover:bg-slate-200 text-slate-800 text-xs font-semibold"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Laporan Penyelesaian Disposisi (Pengganti window.prompt) */}
      {completeDispModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-complete-disp-title"
          onMouseDown={(e) => {
            dispBackdropDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (
              e.target === e.currentTarget &&
              dispBackdropDownRef.current &&
              !updatingDispRef.current
            ) {
              setCompleteDispModal(null);
            }
            dispBackdropDownRef.current = false;
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={dispModalRef}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 mt-auto sm:my-auto"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 shrink-0">
              <div className="space-y-1 min-w-0">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                  <UserCheck className="w-3 h-3" />
                  <span>LAPORAN TINDAK LANJUT DISPOSISI</span>
                </span>
                <h3
                  id="modal-complete-disp-title"
                  className="text-base font-bold text-slate-900 break-words"
                >
                  Selesaikan Disposisi Surat Masuk
                </h3>
              </div>
              <button
                type="button"
                disabled={Boolean(updatingDispId)}
                onClick={() => setCompleteDispModal(null)}
                className="p-2 min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] inline-flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                aria-label="Tutup modal laporan disposisi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmedNotes = completeDispModal.notes.trim();
                if (!trimmedNotes) {
                  showToast('Laporan hasil tindak lanjut wajib diisi.', 'error');
                  return;
                }
                void submitDispositionUpdate(completeDispModal.disp, 'SELESAI', trimmedNotes);
              }}
              className="flex flex-col flex-1 min-h-0 text-xs"
            >
              <div className="overflow-y-auto px-5 py-4 space-y-3 flex-1 min-h-0">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="ss-disp-completion-notes"
                      className="block text-[11px] font-semibold text-slate-700"
                    >
                      Laporan Hasil Tindak Lanjut
                    </label>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {completeDispModal.notes.trim().length}/1000
                    </span>
                  </div>
                  <textarea
                    id="ss-disp-completion-notes"
                    rows={4}
                    required
                    maxLength={1000}
                    disabled={Boolean(updatingDispId)}
                    value={completeDispModal.notes}
                    onChange={(e) =>
                      setCompleteDispModal((prev) =>
                        prev ? { ...prev, notes: e.target.value } : null
                      )
                    }
                    placeholder="Tuliskan ringkasan hasil tindak lanjut disposisi ini..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 disabled:bg-slate-50 disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-slate-200 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  disabled={Boolean(updatingDispId)}
                  onClick={() => setCompleteDispModal(null)}
                  className="px-4 py-2 min-h-[44px] sm:min-h-[38px] rounded-xl bg-slate-200/80 hover:bg-slate-200 text-slate-700 text-xs font-semibold disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={Boolean(updatingDispId)}
                  aria-busy={Boolean(updatingDispId) || undefined}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[44px] sm:min-h-[38px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-50"
                >
                  {updatingDispId ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>Simpan &amp; Tandai Selesai</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
