'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  IdCard,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Pencil,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import { generateCbtExamCardsPdf, type CbtCardStudent } from '@/lib/cbt/exam-card-pdf';
import { buildCbtParticipantAvatarUrl } from '@/lib/cbt/student-avatar';
import { generateCbtRoomAttendancePdf } from '@/lib/cbt/exam-attendance-pdf';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  FormFieldFeedback,
  NoSearchResultState,
  PermissionDeniedState,
} from '@/components/ui/state-views';
import {
  computeParticipantStats,
  pruneSelectedStudentIds,
  validateParticipantUpsertInput,
} from '@/lib/cbt/participants-helpers';

interface ParticipantRow {
  student_id: string;
  full_name: string;
  nis: string | null;
  nisn: string | null;
  classroom_id: string | null;
  classroom_name: string;
  exam_room_name: string | null;
  seat_number: string | null;
  has_account: boolean;
  username: string | null;
  expected_username?: string | null;
  participant_number: string | null;
  plain_password: string | null;
  qr_login_token?: string | null;
  is_expired?: boolean;
  can_view_exam_card?: boolean;
  is_blocked: boolean;
  block_reason: string | null;
  is_logged_in: boolean;
  last_login_at: string | null;
}

interface ClassroomOpt {
  id: string;
  name: string;
}

interface ExamPeriodOpt {
  id: string;
  name: string;
}

interface InstitutionMeta {
  name?: string | null;
  address?: string | null;
  headmaster_name?: string | null;
  head_title_label?: string | null;
}

type StatusFilter = 'ALL' | 'HAS_ACCOUNT' | 'NO_ACCOUNT' | 'EXPIRED' | 'BLOCKED' | 'LOGGED_IN';

type ConfirmDialogState =
  | {
      kind: 'GENERATE_BULK';
      title: string;
      description: string;
      confirmLabel: string;
      tone: 'primary';
      classroomId: string | null;
      studentIds?: string[];
    }
  | {
      kind: 'RESET_PASSWORD';
      title: string;
      description: string;
      confirmLabel: string;
      tone: 'danger';
      studentIds: string[];
    }
  | {
      kind: 'TOGGLE_BLOCK';
      title: string;
      description: string;
      confirmLabel: string;
      tone: 'danger' | 'primary';
      studentIds: string[];
      isBlocked: boolean;
    }
  | {
      kind: 'TOGGLE_CARD_GLOBAL';
      title: string;
      description: string;
      confirmLabel: string;
      tone: 'danger' | 'primary';
      allow: boolean;
    };

async function parseJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await res.text();
    if (!text) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function formatWibDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  });
}

export default function CbtParticipantsPage() {
  const {
    user: sessionUser,
    roles,
    loading: sessionLoading,
    hasPermission,
  } = usePortalSession();

  const canManageParticipants =
    !sessionLoading && Boolean(sessionUser) && hasPermission(PERMISSIONS.CBT_PESERTA_MANAGE);

  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [printingAtt, setPrintingAtt] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [authStatus, setAuthStatus] = useState<'ok' | 'unauthenticated' | 'forbidden'>('ok');
  const [authError, setAuthError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [participants, setParticipants] = useState<ParticipantRow[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomOpt[]>([]);
  const [examPeriods, setExamPeriods] = useState<ExamPeriodOpt[]>([]);
  const [institution, setInstitution] = useState<InstitutionMeta | null>(null);
  const [activeYearName, setActiveYearName] = useState<string | null>(null);
  const [allowStudentExamCard, setAllowStudentExamCard] = useState(false);
  const [skippedNoNisn, setSkippedNoNisn] = useState<
    Array<{ student_id: string; full_name: string; classroom_name: string }>
  >([]);

  // Filters & Pagination
  const [classroomId, setClassroomId] = useState('');
  const [examPeriodId, setExamPeriodId] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [search, setSearch] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Edit modal
  const [editTarget, setEditTarget] = useState<ParticipantRow | null>(null);
  const [editParticipantNo, setEditParticipantNo] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editFormErrors, setEditFormErrors] = useState<{
    username?: string;
    participantNumber?: string;
    password?: string;
  }>({});
  const [editSubmitError, setEditSubmitError] = useState<string | null>(null);

  // Attendance PDF modal
  const [attModalOpen, setAttModalOpen] = useState(false);
  const [attSelectedRoom, setAttSelectedRoom] = useState('');
  const [attSubjectLabel, setAttSubjectLabel] = useState('');
  const [attDateLabel, setAttDateLabel] = useState('');
  const [attError, setAttError] = useState<string | null>(null);

  // Confirm modal
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBlockReason, setConfirmBlockReason] = useState('');

  // Refs for race-condition, double-submit, & focus trap
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const submittingRef = useRef(false);
  const showPasswordsRef = useRef(showPasswords);

  useEffect(() => {
    showPasswordsRef.current = showPasswords;
  }, [showPasswords]);

  const editModalRef = useRef<HTMLDivElement>(null);
  const attModalRef = useRef<HTMLDivElement>(null);
  const confirmModalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(editModalRef, Boolean(editTarget));
  useFocusTrap(attModalRef, attModalOpen);
  useFocusTrap(confirmModalRef, Boolean(confirmDialog));

  const closeAllModals = useCallback(() => {
    setEditTarget(null);
    setEditParticipantNo('');
    setEditPassword('');
    setEditFormErrors({});
    setEditSubmitError(null);
    setAttModalOpen(false);
    setAttSelectedRoom('');
    setAttSubjectLabel('');
    setAttDateLabel('');
    setAttError(null);
    setConfirmDialog(null);
    setConfirmBlockReason('');
  }, []);

  const handleAuthFailure = useCallback(
    (status: 401 | 403, message?: string) => {
      if (status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        setAuthError(message || 'Sesi login Anda telah berakhir. Silakan masuk kembali.');
      } else {
        setAuthStatus('forbidden');
        setAuthError(
          message || 'Akses ditolak. Peran akun Anda tidak memiliki izin mengelola peserta CBT.'
        );
      }
      setParticipants([]);
      setShowPasswords(false);
      setSelectedIds(new Set());
      closeAllModals();
    },
    [closeAllModals]
  );

  const loadData = useCallback(
    async (withPasswords = showPasswordsRef.current, isManual = false) => {
      if (!canManageParticipants) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++requestIdRef.current;

      if (isManual || hasLoadedOnceRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      try {
        const params = new URLSearchParams();
        if (classroomId) params.set('classroom_id', classroomId);
        if (examPeriodId) params.set('exam_period_id', examPeriodId);
        if (withPasswords) params.set('include_passwords', 'true');

        const res = await fetch(`/api/cbt/participants?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const parsed = await parseJsonSafe(res);
        if (reqId !== requestIdRef.current) return;

        if (res.status === 401 || res.status === 403) {
          handleAuthFailure(
            res.status,
            typeof parsed?.error === 'string' ? parsed.error : undefined
          );
          return;
        }

        if (!parsed) {
          setToast({
            type: 'err',
            text: `Server mengembalikan respons tidak terduga (HTTP ${res.status}).`,
          });
          return;
        }

        const json = parsed as {
          ok?: boolean;
          configured?: boolean;
          message?: string;
          error?: string;
          activeYear?: { name?: string; semester?: string } | null;
          allowStudentExamCard?: boolean;
          institution?: InstitutionMeta | null;
          classrooms?: ClassroomOpt[];
          examPeriods?: ExamPeriodOpt[];
          participants?: ParticipantRow[];
        };

        if (json.configured === false) {
          setConfigured(false);
          setToast({ type: 'err', text: json.message || 'DB-3 CBT belum dikonfigurasi.' });
        } else if (!res.ok) {
          setToast({ type: 'err', text: json.error || 'Gagal memuat peserta CBT.' });
        } else {
          hasLoadedOnceRef.current = true;
          setHasLoadedOnce(true);
          setAuthStatus('ok');
          setAuthError(null);
          setConfigured(true);
          const nextRows = json.participants || [];
          setParticipants(nextRows);
          const validIds = new Set(nextRows.map((r) => r.student_id));
          setSelectedIds((prev) => pruneSelectedStudentIds(prev, validIds));
          setClassrooms(json.classrooms || []);
          setExamPeriods(json.examPeriods || []);
          setInstitution(json.institution || null);
          setAllowStudentExamCard(Boolean(json.allowStudentExamCard));
          setActiveYearName(
            json.activeYear?.name
              ? `${json.activeYear.name}${json.activeYear.semester ? ` (${json.activeYear.semester})` : ''}`
              : null
          );
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (reqId !== requestIdRef.current) return;
        setToast({ type: 'err', text: 'Gagal terhubung ke server. Periksa koneksi jaringan Anda.' });
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [canManageParticipants, classroomId, examPeriodId, handleAuthFailure]
  );

  useEffect(() => {
    if (sessionLoading) return;
    if (!canManageParticipants) {
      const id = window.setTimeout(() => {
        setLoading(false);
      }, 0);
      return () => window.clearTimeout(id);
    }

    const id = window.setTimeout(() => {
      void loadData(showPasswordsRef.current, false);
    }, 0);
    return () => {
      window.clearTimeout(id);
      abortRef.current?.abort();
    };
  }, [sessionLoading, canManageParticipants, loadData]);

  // Escape handler for all page modals
  useEffect(() => {
    if (!editTarget && !attModalOpen && !confirmDialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (busy || printingAtt) return;
      if (confirmDialog) {
        setConfirmDialog(null);
        setConfirmBlockReason('');
      } else if (editTarget) {
        setEditTarget(null);
        setEditParticipantNo('');
        setEditPassword('');
        setEditFormErrors({});
        setEditSubmitError(null);
      } else if (attModalOpen) {
        setAttModalOpen(false);
        setAttSelectedRoom('');
        setAttSubjectLabel('');
        setAttDateLabel('');
        setAttError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editTarget, attModalOpen, confirmDialog, busy, printingAtt]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return participants.filter((p) => {
      if (statusFilter === 'HAS_ACCOUNT' && !p.has_account) return false;
      if (statusFilter === 'NO_ACCOUNT' && (p.has_account || p.is_expired)) return false;
      if (statusFilter === 'EXPIRED' && !p.is_expired) return false;
      if (statusFilter === 'BLOCKED' && !p.is_blocked) return false;
      if (statusFilter === 'LOGGED_IN' && !p.is_logged_in) return false;
      if (!q) return true;
      return (
        p.full_name.toLowerCase().includes(q) ||
        (p.nis || '').toLowerCase().includes(q) ||
        (p.nisn || '').toLowerCase().includes(q) ||
        (p.username || '').toLowerCase().includes(q) ||
        (p.participant_number || '').toLowerCase().includes(q) ||
        p.classroom_name.toLowerCase().includes(q)
      );
    });
  }, [participants, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  const selectedInFiltered = useMemo(
    () => filtered.filter((p) => selectedIds.has(p.student_id)),
    [filtered, selectedIds]
  );

  const selectedInFilteredIds = useMemo(
    () => selectedInFiltered.map((p) => p.student_id),
    [selectedInFiltered]
  );

  const stats = useMemo(() => computeParticipantStats(participants), [participants]);

  const availableRooms = useMemo(() => {
    const set = new Set<string>();
    for (const p of participants) {
      set.add((p.exam_room_name || '').trim() || 'Belum Ditempatkan ke Ruang');
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  }, [participants]);

  function handleTogglePasswords() {
    if (!canManageParticipants) return;
    if (showPasswords) {
      showPasswordsRef.current = false;
      setShowPasswords(false);
      setParticipants((prev) => prev.map((p) => ({ ...p, plain_password: null })));
    } else {
      showPasswordsRef.current = true;
      setShowPasswords(true);
      void loadData(true, true);
    }
  }

  function handleResetFilters() {
    setSearch('');
    setStatusFilter('ALL');
    setClassroomId('');
    setExamPeriodId('');
    setSelectedIds(new Set());
    setPage(1);
  }

  function toggleSelectAll() {
    if (selectedInFiltered.length === filtered.length && filtered.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((p) => p.student_id)));
    }
  }

  function toggleSelectOne(studentId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  async function runAction(
    body: Record<string, unknown>
  ): Promise<{ ok: boolean; error?: string }> {
    if (!canManageParticipants || submittingRef.current) {
      return { ok: false, error: 'Permintaan sedang diproses atau tidak memiliki izin.' };
    }

    submittingRef.current = true;
    setBusy(true);
    setToast(null);

    try {
      const res = await fetch('/api/cbt/participants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const parsed = await parseJsonSafe(res);

      if (res.status === 401 || res.status === 403) {
        handleAuthFailure(
          res.status,
          typeof parsed?.error === 'string' ? parsed.error : undefined
        );
        return { ok: false, error: typeof parsed?.error === 'string' ? parsed.error : undefined };
      }

      if (!parsed) {
        const msg = `Server mengembalikan respons tidak terduga (HTTP ${res.status}).`;
        setToast({ type: 'err', text: msg });
        return { ok: false, error: msg };
      }

      const json = parsed as {
        ok?: boolean;
        message?: string;
        error?: string;
        skippedNoNisn?: Array<{ student_id: string; full_name: string; classroom_name: string }>;
      };

      if (!res.ok) {
        const errMsg = json.error || 'Aksi gagal diproses.';
        setToast({ type: 'err', text: errMsg });
        return { ok: false, error: errMsg };
      }

      setToast({ type: 'ok', text: json.message || 'Berhasil diperbarui.' });
      if (Array.isArray(json.skippedNoNisn)) {
        setSkippedNoNisn(json.skippedNoNisn);
      }
      setSelectedIds(new Set());
      await loadData(showPasswordsRef.current, true);
      return { ok: true };
    } catch {
      const msg = 'Terjadi kesalahan jaringan saat memproses aksi.';
      setToast({ type: 'err', text: msg });
      return { ok: false, error: msg };
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  function openGenerateBulkConfirm() {
    if (!canManageParticipants || busy || !configured) return;
    const ids = [...selectedInFilteredIds];
    const label =
      ids.length > 0
        ? `${ids.length} siswa terpilih`
        : classroomId
          ? 'seluruh siswa di rombel terpilih'
          : 'seluruh siswa aktif';

    closeAllModals();
    setConfirmDialog({
      kind: 'GENERATE_BULK',
      title: 'Generate Akun CBT Massal',
      description: `Buat atau perbarui akun CBT untuk ${label} yang belum memiliki akun aktif di semester ini? Siswa tanpa NISN akan dilewati secara otomatis.`,
      confirmLabel: 'Ya, Generate Akun',
      tone: 'primary',
      classroomId: classroomId || null,
      studentIds: ids.length > 0 ? ids : undefined,
    });
  }

  function openResetPasswordConfirm(ids: string[]) {
    if (!canManageParticipants || busy || ids.length === 0) return;
    closeAllModals();
    setConfirmDialog({
      kind: 'RESET_PASSWORD',
      title: 'Reset Password Peserta CBT',
      description: `Reset password menjadi 10 karakter acak baru dan akhiri sesi login aktif untuk ${ids.length} peserta terpilih?`,
      confirmLabel: 'Reset Password',
      tone: 'danger',
      studentIds: ids,
    });
  }

  function openToggleBlockConfirm(ids: string[], shouldBlock: boolean) {
    if (!canManageParticipants || busy || ids.length === 0) return;
    closeAllModals();
    setConfirmBlockReason('');
    setConfirmDialog({
      kind: 'TOGGLE_BLOCK',
      title: shouldBlock ? 'Blokir Akun Peserta CBT' : 'Buka Blokir Akun Peserta',
      description: shouldBlock
        ? `Blokir ${ids.length} akun peserta CBT dan hentikan sesi login aktif mereka?`
        : `Aktifkan kembali ${ids.length} akun peserta CBT agar dapat mengikuti ujian?`,
      confirmLabel: shouldBlock ? 'Ya, Blokir Akun' : 'Ya, Buka Blokir',
      tone: shouldBlock ? 'danger' : 'primary',
      studentIds: ids,
      isBlocked: shouldBlock,
    });
  }

  function openGlobalCardAccessConfirm(allow: boolean) {
    if (!canManageParticipants || busy || !configured) return;
    closeAllModals();
    setConfirmDialog({
      kind: 'TOGGLE_CARD_GLOBAL',
      title: allow ? 'Buka Akses Global Kartu Ujian' : 'Tutup Akses Global Kartu Ujian',
      description: allow
        ? 'Izinkan peserta yang kartu individunya terbuka untuk melihat & mengunduh kartu ujian dari Portal Siswa dan /cbt?'
        : 'Tutup akses lihat kartu ujian untuk seluruh peserta pada Portal Siswa dan /cbt?',
      confirmLabel: allow ? 'Buka Akses Global' : 'Tutup Akses Global',
      tone: allow ? 'primary' : 'danger',
      allow,
    });
  }

  async function handleConfirmDialogSubmit(e: FormEvent) {
    e.preventDefault();
    if (!confirmDialog || busy) return;

    let result: { ok: boolean; error?: string } = { ok: false };
    if (confirmDialog.kind === 'GENERATE_BULK') {
      result = await runAction({
        action: 'GENERATE_BULK',
        classroom_id: confirmDialog.classroomId,
        student_ids: confirmDialog.studentIds,
        overwrite_existing: false,
      });
    } else if (confirmDialog.kind === 'RESET_PASSWORD') {
      result = await runAction({
        action: 'RESET_PASSWORD',
        student_ids: confirmDialog.studentIds,
      });
    } else if (confirmDialog.kind === 'TOGGLE_BLOCK') {
      result = await runAction({
        action: 'TOGGLE_BLOCK',
        student_ids: confirmDialog.studentIds,
        is_blocked: confirmDialog.isBlocked,
        block_reason: confirmDialog.isBlocked ? confirmBlockReason.trim() || null : null,
      });
    } else if (confirmDialog.kind === 'TOGGLE_CARD_GLOBAL') {
      result = await runAction({
        action: 'TOGGLE_CARD_ACCESS',
        scope: 'GLOBAL',
        allow: confirmDialog.allow,
      });
    }

    if (result.ok) {
      setConfirmDialog(null);
      setConfirmBlockReason('');
    }
  }

  async function handlePrintCards(targetRows?: ParticipantRow[]) {
    if (!canManageParticipants || submittingRef.current) return;

    submittingRef.current = true;
    setBusy(true);
    setToast(null);

    try {
      const params = new URLSearchParams({ include_passwords: 'true' });
      if (classroomId) params.set('classroom_id', classroomId);
      if (examPeriodId) params.set('exam_period_id', examPeriodId);
      const res = await fetch(`/api/cbt/participants?${params.toString()}`, { cache: 'no-store' });
      const parsed = await parseJsonSafe(res);

      if (res.status === 401 || res.status === 403) {
        handleAuthFailure(
          res.status,
          typeof parsed?.error === 'string' ? parsed.error : undefined
        );
        return;
      }

      const json = (parsed || {}) as {
        participants?: ParticipantRow[];
        allowQrLogin?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal memuat kredensial untuk cetak kartu.' });
        return;
      }

      const freshMap = new Map((json.participants || []).map((p) => [p.student_id, p]));
      const baseList =
        targetRows && targetRows.length > 0
          ? targetRows
          : selectedInFiltered.length > 0
            ? selectedInFiltered
            : filtered;

      const printable: CbtCardStudent[] = [];
      for (const row of baseList) {
        const fresh = freshMap.get(row.student_id);
        if (!fresh?.has_account || !fresh.username || !fresh.plain_password) continue;
        printable.push({
          student_id: fresh.student_id,
          full_name: fresh.full_name,
          avatar_url: buildCbtParticipantAvatarUrl(fresh.student_id),
          nis: fresh.nis,
          classroom_name: fresh.classroom_name,
          participant_number: fresh.participant_number,
          username: fresh.username,
          plain_password: fresh.plain_password,
          qr_login_token: fresh.qr_login_token ?? null,
          exam_room_name: fresh.exam_room_name,
          seat_number: fresh.seat_number,
        });
      }

      if (printable.length === 0) {
        setToast({
          type: 'err',
          text: 'Tidak ada peserta berakun CBT aktif pada pilihan ini. Generate akun terlebih dahulu.',
        });
        return;
      }

      const selectedPeriod = examPeriods.find((p) => p.id === examPeriodId);
      const selectedCls = classrooms.find((c) => c.id === classroomId);

      await generateCbtExamCardsPdf(printable, {
        institutionName: institution?.name || 'SiM-M Madrasah',
        institutionAddress: institution?.address,
        examTitle: selectedPeriod?.name || 'UJIAN BERBASIS KOMPUTER (CBT)',
        academicYear: activeYearName,
        headTitleLabel: institution?.head_title_label,
        principalName: institution?.headmaster_name,
        principalNip: null,
        loginBaseUrl: window.location.origin,
        includeQrCode: Boolean(json.allowQrLogin),
      });

      // Catat log aktivitas secara best-effort agar gagal log tidak menutupi unduhan PDF yang berhasil
      try {
        const logRes = await fetch('/api/cbt/participants', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'LOG_PRINT_CARDS',
            count: printable.length,
            classroom_name: selectedCls?.name || null,
            exam_period_name: selectedPeriod?.name || null,
          }),
        });
        if (logRes.status === 401 || logRes.status === 403) {
          handleAuthFailure(logRes.status);
          return;
        }
      } catch {
        // Abaikan error pencatatan log best-effort
      }

      setToast({
        type: 'ok',
        text: `Berhasil mengunduh PDF Kartu Peserta CBT untuk ${printable.length} siswa.`,
      });
    } catch {
      setToast({ type: 'err', text: 'Gagal membuat PDF Kartu Peserta CBT.' });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  function openEditModal(row: ParticipantRow) {
    if (!canManageParticipants || busy) return;
    closeAllModals();
    setEditTarget(row);
    setEditParticipantNo(row.participant_number || row.nis || '');
    setEditPassword('');
    setEditFormErrors({});
    setEditSubmitError(null);
  }

  function closeEditModal() {
    if (busy) return;
    setEditTarget(null);
    setEditParticipantNo('');
    setEditPassword('');
    setEditFormErrors({});
    setEditSubmitError(null);
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!canManageParticipants || !editTarget || busy) return;

    const expectedUsername = editTarget.expected_username || editTarget.username || '';
    const validation = validateParticipantUpsertInput({
      expectedUsername,
      participantNumber: editParticipantNo,
      password: editPassword,
    });

    if (!validation.valid) {
      setEditFormErrors(validation.errors);
      setEditSubmitError(
        validation.errors.username ||
          validation.errors.participantNumber ||
          validation.errors.password ||
          'Periksa kembali isian formulir.'
      );
      return;
    }

    setEditFormErrors({});
    setEditSubmitError(null);

    const res = await runAction({
      action: 'UPSERT_ONE',
      student_id: editTarget.student_id,
      participant_number: editParticipantNo.trim() || null,
      password: editPassword.trim() || undefined,
    });

    if (res.ok) {
      setEditTarget(null);
      setEditParticipantNo('');
      setEditPassword('');
      setEditFormErrors({});
      setEditSubmitError(null);
    } else {
      setEditSubmitError(res.error || 'Gagal menyimpan akun peserta CBT.');
    }
  }

  function openAttModal() {
    if (!canManageParticipants || busy || !configured || participants.length === 0) return;
    closeAllModals();
    setAttSelectedRoom('');
    setAttSubjectLabel('');
    setAttDateLabel('');
    setAttError(null);
    setAttModalOpen(true);
  }

  function closeAttModal() {
    if (printingAtt) return;
    setAttModalOpen(false);
    setAttSelectedRoom('');
    setAttSubjectLabel('');
    setAttDateLabel('');
    setAttError(null);
  }

  function handlePrintAttendancePdf(e: FormEvent) {
    e.preventDefault();
    if (!canManageParticipants || printingAtt) return;
    setPrintingAtt(true);
    setAttError(null);

    try {
      const selectedPeriod = examPeriods.find((p) => p.id === examPeriodId);
      const roomCount = generateCbtRoomAttendancePdf(participants, {
        mode: 'SIGNATURE_FORM',
        institutionName: institution?.name || 'SiM-M Madrasah / Sekolah',
        institutionAddress: institution?.address,
        headTitleLabel: institution?.head_title_label,
        headmasterName: institution?.headmaster_name,
        examPeriodName: selectedPeriod?.name || 'Ujian Berbasis Komputer (CBT)',
        subjectName: attSubjectLabel.trim() || null,
        examDateLabel: attDateLabel.trim() || null,
        academicYear: activeYearName,
        selectedRoomName: attSelectedRoom || null,
      });

      if (roomCount === 0) {
        setAttError('Tidak ada peserta pada ruang ujian yang dipilih.');
        return;
      }

      setAttModalOpen(false);
      setAttSelectedRoom('');
      setAttSubjectLabel('');
      setAttDateLabel('');
      setAttError(null);
      setToast({
        type: 'ok',
        text: `PDF Daftar Hadir TTD Fisik berhasil diunduh (${roomCount} ruang ujian).`,
      });
    } catch {
      setAttError('Gagal membuat file PDF Absensi Ruang. Silakan coba lagi.');
    } finally {
      setPrintingAtt(false);
    }
  }

  // Gate unauthenticated / forbidden early
  if ((!sessionLoading && !sessionUser) || authStatus === 'unauthenticated') {
    return (
      <div className="max-w-lg mx-auto my-8 bg-white rounded-3xl border border-amber-200 p-6 sm:p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
            Sesi Autentikasi Diperlukan
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {authError ||
              'Sesi login Anda telah berakhir atau belum terautentikasi. Silakan masuk kembali untuk mengelola peserta CBT.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <Link
            href="/login?next=/portal/cbt/peserta"
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition"
          >
            <LogIn className="w-4 h-4" />
            <span>Masuk Kembali</span>
          </Link>
        </div>
      </div>
    );
  }

  if (
    (!sessionLoading && sessionUser && !hasPermission(PERMISSIONS.CBT_PESERTA_MANAGE)) ||
    authStatus === 'forbidden'
  ) {
    return (
      <div className="mt-4">
        <PermissionDeniedState
          description={
            authError ||
            'Peran akun Anda tidak memiliki hak akses untuk mengelola akun peserta dan Kartu Ujian CBT.'
          }
          currentRoles={roles}
        />
      </div>
    );
  }

  const initialLoading = sessionLoading || (loading && !hasLoadedOnce);
  const startItemNum = filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endItemNum = Math.min(safePage * pageSize, filtered.length);

  return (
    <div className="min-w-0 w-full max-w-full space-y-5">
      {/* Header */}
      <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <IdCard className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 break-words">
              Peserta CBT &amp; Cetak Kartu Ujian
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed break-words">
              Kelola username &amp; password khusus login CBT siswa, blokir/reset sesi, dan cetak
              Kartu Peserta PDF ber-QR Code.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busy || refreshing || !configured || initialLoading}
            onClick={openGenerateBulkConfirm}
            className="col-span-2 sm:col-span-1 min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>Generate Akun Massal</span>
          </button>
          <button
            type="button"
            disabled={busy || !configured || initialLoading}
            aria-busy={busy || undefined}
            onClick={() => void handlePrintCards()}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5 shrink-0" />
            <span>
              Cetak Kartu PDF {selectedInFilteredIds.length > 0 ? `(${selectedInFilteredIds.length})` : ''}
            </span>
          </button>
          <button
            type="button"
            disabled={busy || !configured || participants.length === 0 || initialLoading}
            onClick={openAttModal}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold transition disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5 shrink-0" />
            <span>Absensi Ruang PDF</span>
          </button>
          <button
            type="button"
            disabled={loading || refreshing || busy}
            aria-busy={refreshing || undefined}
            aria-label="Segarkan data peserta CBT"
            onClick={() => void loadData(showPasswordsRef.current, true)}
            className="col-span-2 sm:col-span-1 min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Menyegarkan...' : 'Segarkan'}</span>
          </button>
        </div>
      </section>

      {toast && (
        <div
          role={toast.type === 'err' ? 'alert' : 'status'}
          aria-live="polite"
          className={`rounded-2xl border p-3.5 text-xs flex items-center justify-between gap-3 ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <span className="break-words">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup pemberitahuan"
            className="p-1 rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {skippedNoNisn.length > 0 && (
        <div
          role="status"
          className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="font-bold flex items-start gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                {skippedNoNisn.length} siswa dilewati saat generate akun karena NISN belum diisi di
                data induk:
              </span>
            </span>
            <button
              type="button"
              onClick={() => setSkippedNoNisn([])}
              aria-label="Tutup daftar siswa tanpa NISN"
              className="p-1 rounded-lg hover:bg-amber-100 text-amber-800 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {skippedNoNisn.map((s) => (
              <span
                key={s.student_id}
                className="px-2 py-0.5 rounded bg-white border border-amber-200 text-[11px] font-medium"
              >
                {s.full_name} ({s.classroom_name})
              </span>
            ))}
          </div>
        </div>
      )}

      {initialLoading ? (
        <div role="status" aria-live="polite" aria-label="Memuat data peserta CBT" className="space-y-5">
          <div className="h-20 rounded-2xl bg-white border border-slate-200/80 animate-pulse" />
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className={`h-24 rounded-2xl bg-white border border-slate-200/80 animate-pulse ${
                  i === 5 ? 'col-span-2 lg:col-span-1' : ''
                }`}
              />
            ))}
          </div>
          <div className="h-72 rounded-2xl bg-white border border-slate-200/80 animate-pulse" />
        </div>
      ) : (
        <>
          {/* Sakelar Global Akses Lihat Kartu Ujian Peserta */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-slate-900">
                Akses Lihat Kartu Ujian Peserta {activeYearName ? `(${activeYearName})` : ''}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Izin utama untuk membuka tampilan kartu ujian di portal siswa (`/portal/siswa/ujian`)
                dan `/cbt`. Kartu per siswa tetap bisa dibuka/kunci secara individu dan otomatis
                tertutup saat berganti semester.
              </p>
            </div>
            <button
              type="button"
              disabled={busy || !configured}
              onClick={() => openGlobalCardAccessConfirm(!allowStudentExamCard)}
              className={`min-h-[44px] sm:min-h-[38px] shrink-0 px-4 py-2 rounded-xl text-xs font-bold border transition ${
                allowStudentExamCard
                  ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white'
                  : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
              }`}
            >
              {allowStudentExamCard
                ? 'Akses Global: TERBUKA (Klik Tutup)'
                : 'Akses Global: TERTUTUP (Klik Buka)'}
            </button>
          </div>

          {/* Ringkasan Statistik */}
          <section
            aria-label="Ringkasan statistik peserta CBT"
            className="grid grid-cols-2 lg:grid-cols-5 gap-3"
          >
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">Total Siswa Aktif</p>
              <p className="text-xl font-extrabold mt-1 tabular-nums text-slate-900">
                {stats.total}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">Punya Akun CBT</p>
              <p className="text-xl font-extrabold mt-1 tabular-nums text-emerald-700">
                {stats.withAcc}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">Belum Ada Akun</p>
              <p className="text-xl font-extrabold mt-1 tabular-nums text-amber-700">
                {stats.withoutAcc}
              </p>
              {stats.expired > 0 && (
                <p className="text-[10px] text-amber-600 font-semibold mt-0.5 tabular-nums">
                  +{stats.expired} perlu generate ulang
                </p>
              )}
            </div>
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">Sedang Login</p>
              <p className="text-xl font-extrabold mt-1 tabular-nums text-sky-700">
                {stats.loggedIn}
              </p>
            </div>
            <div className="col-span-2 lg:col-span-1 bg-white rounded-2xl border border-slate-200/80 p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">Akun Diblokir</p>
              <p className="text-xl font-extrabold mt-1 tabular-nums text-rose-700">
                {stats.blocked}
              </p>
            </div>
          </section>

          {/* Filter & Bulk Action Bar */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
              <div className="relative sm:col-span-2 lg:col-span-4">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Cari nama, NIS, NISN, username, atau kelas..."
                  aria-label="Cari peserta CBT"
                  className="w-full min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                />
              </div>
              <select
                value={classroomId}
                onChange={(e) => {
                  setClassroomId(e.target.value);
                  setSelectedIds(new Set());
                  setPage(1);
                }}
                aria-label="Filter rombel"
                className="lg:col-span-2 min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              >
                <option value="">Semua Rombel</option>
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={examPeriodId}
                onChange={(e) => {
                  setExamPeriodId(e.target.value);
                  setSelectedIds(new Set());
                  setPage(1);
                }}
                aria-label="Filter periode ujian untuk ruang dan kursi"
                className="lg:col-span-3 min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              >
                <option value="">Periode Ujian (Info Ruang/Kursi)</option>
                {examPeriods.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as StatusFilter);
                  setPage(1);
                }}
                aria-label="Filter status akun peserta"
                className="lg:col-span-2 min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              >
                <option value="ALL">Semua Status</option>
                <option value="HAS_ACCOUNT">Sudah Ada Akun</option>
                <option value="NO_ACCOUNT">Belum Ada Akun</option>
                <option value="EXPIRED">Perlu Generate Ulang ({stats.expired})</option>
                <option value="LOGGED_IN">Sedang Login</option>
                <option value="BLOCKED">Diblokir</option>
              </select>
              <button
                type="button"
                onClick={handleTogglePasswords}
                disabled={refreshing || busy}
                aria-label={showPasswords ? 'Sembunyikan password CBT' : 'Tampilkan password CBT'}
                title={showPasswords ? 'Sembunyikan password' : 'Tampilkan password'}
                className={`lg:col-span-1 min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 rounded-xl border text-xs font-semibold transition ${
                  showPasswords
                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                <span className="lg:hidden">{showPasswords ? 'Sembunyikan' : 'Password'}</span>
              </button>
            </div>

            {/* Bulk actions when selected */}
            {selectedInFilteredIds.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-800">
                    {selectedInFilteredIds.length} siswa dipilih
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 underline"
                  >
                    Batal pilih
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openResetPasswordConfirm(selectedInFilteredIds)}
                    className="min-h-[38px] sm:min-h-[32px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> Reset Password
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction({ action: 'RESET_LOGIN', student_ids: selectedInFilteredIds })
                    }
                    className="min-h-[38px] sm:min-h-[32px] px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 font-semibold inline-flex items-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" /> Reset Login
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction({
                        action: 'TOGGLE_CARD_ACCESS',
                        scope: 'STUDENTS',
                        student_ids: selectedInFilteredIds,
                        allow: true,
                      })
                    }
                    className="min-h-[38px] sm:min-h-[32px] px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold inline-flex items-center gap-1.5"
                  >
                    <IdCard className="w-3.5 h-3.5" /> Buka Kartu
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction({
                        action: 'TOGGLE_CARD_ACCESS',
                        scope: 'STUDENTS',
                        student_ids: selectedInFilteredIds,
                        allow: false,
                      })
                    }
                    className="min-h-[38px] sm:min-h-[32px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5"
                  >
                    <IdCard className="w-3.5 h-3.5" /> Tutup Kartu
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openToggleBlockConfirm(selectedInFilteredIds, true)}
                    className="min-h-[38px] sm:min-h-[32px] px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold inline-flex items-center gap-1.5"
                  >
                    <Ban className="w-3.5 h-3.5" /> Blokir
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openToggleBlockConfirm(selectedInFilteredIds, false)}
                    className="min-h-[38px] sm:min-h-[32px] px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold inline-flex items-center gap-1.5"
                  >
                    <Unlock className="w-3.5 h-3.5" /> Buka Blokir
                  </button>
                </div>
              </div>
            )}

            {/* Empty / Filter Empty State */}
            {filtered.length === 0 ? (
              <NoSearchResultState
                compact
                query={search}
                title={
                  participants.length === 0
                    ? 'Belum Ada Data Siswa Aktif'
                    : 'Peserta Tidak Ditemukan'
                }
                description={
                  participants.length === 0
                    ? 'Belum ada data siswa aktif pada tahun ajaran/rombel yang dipilih.'
                    : 'Tidak ada peserta CBT yang cocok dengan filter status atau kata kunci pencarian.'
                }
                onReset={
                  search || statusFilter !== 'ALL' || classroomId || examPeriodId
                    ? handleResetFilters
                    : undefined
                }
                resetLabel="Reset Semua Filter"
              />
            ) : (
              <>
                {/* Mobile Select-All Bar & Card View (< md) */}
                <div className="md:hidden space-y-2.5">
                  <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80 text-xs">
                    <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={
                          filtered.length > 0 && selectedInFiltered.length === filtered.length
                        }
                        onChange={toggleSelectAll}
                        aria-label="Pilih semua peserta hasil filter"
                        className="w-4 h-4 rounded border-slate-300 text-emerald-600"
                      />
                      <span>Pilih Semua ({filtered.length})</span>
                    </label>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      Hal. {safePage}/{totalPages}
                    </span>
                  </div>

                  {paginatedRows.map((p) => (
                    <div
                      key={p.student_id}
                      className="rounded-xl border border-slate-200/90 bg-slate-50/40 p-3.5 space-y-3"
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(p.student_id)}
                          onChange={() => toggleSelectOne(p.student_id)}
                          aria-label={`Pilih ${p.full_name}`}
                          className="w-4 h-4 mt-0.5 rounded border-slate-300 text-emerald-600 shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <p className="text-xs font-extrabold text-slate-900 break-words">
                              {p.full_name}
                            </p>
                            {p.is_expired ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                Perlu Generate Ulang
                              </span>
                            ) : !p.has_account ? (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                Belum Akun
                              </span>
                            ) : p.is_blocked ? (
                              <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                                Diblokir
                              </span>
                            ) : p.is_logged_in ? (
                              <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold">
                                Aktif Login
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                Siap Ujian
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 break-words">
                            {p.classroom_name} {p.nis ? `· NIS ${p.nis}` : ''}{' '}
                            {p.nisn ? `· NISN ${p.nisn}` : '· NISN kosong'}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px] bg-white rounded-xl border border-slate-200/70 p-2.5">
                        <div className="min-w-0">
                          <p className="text-[10px] text-slate-400">Username / No. Peserta</p>
                          {p.has_account ? (
                            <p className="font-mono font-bold text-slate-800 truncate">
                              {p.username}{' '}
                              <span className="font-normal text-slate-400">
                                ({p.participant_number || '—'})
                              </span>
                            </p>
                          ) : (
                            <p className="text-slate-400 italic">Belum dibuat</p>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] text-slate-400">Password CBT</p>
                          {!p.has_account ? (
                            <p className="text-slate-300">—</p>
                          ) : showPasswords && p.plain_password ? (
                            <p className="font-mono font-bold text-amber-900 truncate">
                              {p.plain_password}
                            </p>
                          ) : (
                            <p className="font-mono text-slate-400 tracking-widest">••••••</p>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] text-slate-400">Ruang / Kursi</p>
                          <p className="text-slate-700 truncate">
                            {p.exam_room_name
                              ? `${p.exam_room_name}${p.seat_number ? ` · ${p.seat_number}` : ''}`
                              : '—'}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] text-slate-400">Kartu &amp; Login</p>
                          <p className="text-slate-700 truncate">
                            {p.has_account
                              ? `${p.can_view_exam_card ? 'Kartu Terbuka' : 'Kartu Tertutup'} · ${
                                  p.last_login_at ? formatWibDateTime(p.last_login_at) : 'Belum login'
                                }`
                              : '—'}
                          </p>
                        </div>
                      </div>

                      {p.is_blocked && p.block_reason && (
                        <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 break-words">
                          Alasan blokir: {p.block_reason}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openEditModal(p)}
                          className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold"
                        >
                          <Pencil className="w-3.5 h-3.5" /> Kelola
                        </button>
                        {p.has_account && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction({
                                  action: 'TOGGLE_CARD_ACCESS',
                                  scope: 'STUDENTS',
                                  student_ids: [p.student_id],
                                  allow: !p.can_view_exam_card,
                                })
                              }
                              className={`min-h-[40px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
                                p.can_view_exam_card
                                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                                  : 'border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              <IdCard className="w-3.5 h-3.5" />
                              <span>{p.can_view_exam_card ? 'Tutup' : 'Buka'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handlePrintCards([p])}
                              aria-label={`Cetak kartu PDF ${p.full_name}`}
                              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            {p.is_logged_in && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void runAction({
                                    action: 'RESET_LOGIN',
                                    student_ids: [p.student_id],
                                  })
                                }
                                aria-label={`Reset sesi login ${p.full_name}`}
                                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 text-sky-700"
                              >
                                <LogOut className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openToggleBlockConfirm([p.student_id], !p.is_blocked)}
                              aria-label={
                                p.is_blocked ? `Buka blokir ${p.full_name}` : `Blokir ${p.full_name}`
                              }
                              className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border ${
                                p.is_blocked
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-rose-200 bg-rose-50 text-rose-700'
                              }`}
                            >
                              {p.is_blocked ? (
                                <Unlock className="w-3.5 h-3.5" />
                              ) : (
                                <Ban className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2.5 w-9">
                          <input
                            type="checkbox"
                            checked={
                              filtered.length > 0 && selectedInFiltered.length === filtered.length
                            }
                            onChange={toggleSelectAll}
                            aria-label="Pilih semua peserta"
                          />
                        </th>
                        <th className="px-3 py-2.5">Siswa &amp; Kelas</th>
                        <th className="px-3 py-2.5">Username &amp; No. Peserta</th>
                        <th className="px-3 py-2.5">Password CBT</th>
                        <th className="px-3 py-2.5">Ruang / Kursi</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedRows.map((p) => (
                        <tr key={p.student_id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(p.student_id)}
                              onChange={() => toggleSelectOne(p.student_id)}
                              aria-label={`Pilih ${p.full_name}`}
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-bold text-slate-900">{p.full_name}</div>
                            <div className="text-[11px] text-slate-500">
                              {p.classroom_name} {p.nis ? `· NIS ${p.nis}` : ''}{' '}
                              {p.nisn ? `· NISN ${p.nisn}` : '· NISN kosong'}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            {p.has_account ? (
                              <div>
                                <div className="font-mono font-bold text-slate-800">{p.username}</div>
                                <div className="text-[10px] text-slate-400">
                                  {p.participant_number || '—'}
                                </div>
                              </div>
                            ) : p.is_expired ? (
                              <span className="text-amber-700 font-semibold text-[11px]">
                                Kedaluwarsa (Semester Lama)
                              </span>
                            ) : (
                              <span className="text-slate-400 italic">Belum dibuat</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono">
                            {!p.has_account ? (
                              <span className="text-slate-300">—</span>
                            ) : showPasswords && p.plain_password ? (
                              <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                                {p.plain_password}
                              </span>
                            ) : (
                              <span className="text-slate-400 tracking-widest">••••••</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">
                            {p.exam_room_name ? (
                              <span>
                                {p.exam_room_name}
                                {p.seat_number ? ` · Kursi ${p.seat_number}` : ''}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            {p.is_expired ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                Perlu Generate Ulang
                              </span>
                            ) : !p.has_account ? (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                Belum Akun
                              </span>
                            ) : p.is_blocked ? (
                              <div className="space-y-1">
                                <span className="inline-block px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                                  Diblokir
                                </span>
                                {p.block_reason && (
                                  <p className="text-[10px] text-rose-600 max-w-[180px] truncate" title={p.block_reason}>
                                    {p.block_reason}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1">
                                  {p.is_logged_in ? (
                                    <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold">
                                      Aktif Login
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                      Siap Ujian
                                    </span>
                                  )}
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                      p.can_view_exam_card
                                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                        : 'bg-slate-50 text-slate-500 border-slate-200'
                                    }`}
                                  >
                                    {p.can_view_exam_card ? 'Kartu Terbuka' : 'Kartu Tertutup'}
                                  </span>
                                </div>
                                {p.last_login_at && (
                                  <p className="text-[10px] text-slate-400">
                                    Login: {formatWibDateTime(p.last_login_at)} WIB
                                  </p>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openEditModal(p)}
                              aria-label={`Edit atau buat akun CBT ${p.full_name}`}
                              className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                              title="Edit / Buat Akun CBT"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {p.has_account && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction({
                                      action: 'TOGGLE_CARD_ACCESS',
                                      scope: 'STUDENTS',
                                      student_ids: [p.student_id],
                                      allow: !p.can_view_exam_card,
                                    })
                                  }
                                  aria-label={
                                    p.can_view_exam_card
                                      ? `Tutup akses kartu ${p.full_name}`
                                      : `Buka akses kartu ${p.full_name}`
                                  }
                                  className={`min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border ${
                                    p.can_view_exam_card
                                      ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                                      : 'border-slate-200 text-slate-500 hover:bg-slate-100'
                                  }`}
                                  title={
                                    p.can_view_exam_card
                                      ? 'Tutup Akses Lihat Kartu Siswa'
                                      : 'Buka Akses Lihat Kartu Siswa'
                                  }
                                >
                                  <IdCard className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handlePrintCards([p])}
                                  aria-label={`Cetak kartu PDF ${p.full_name}`}
                                  className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                                  title="Cetak Kartu Ujian PDF"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </button>
                                {p.is_logged_in && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction({
                                        action: 'RESET_LOGIN',
                                        student_ids: [p.student_id],
                                      })
                                    }
                                    aria-label={`Reset sesi login ${p.full_name}`}
                                    className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-sky-200 hover:bg-sky-50 text-sky-700"
                                    title="Reset Sesi Login"
                                  >
                                    <LogOut className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    openToggleBlockConfirm([p.student_id], !p.is_blocked)
                                  }
                                  aria-label={
                                    p.is_blocked
                                      ? `Buka blokir ${p.full_name}`
                                      : `Blokir akun ${p.full_name}`
                                  }
                                  className={`min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border ${
                                    p.is_blocked
                                      ? 'border-emerald-200 hover:bg-emerald-50 text-emerald-700'
                                      : 'border-rose-200 hover:bg-rose-50 text-rose-700'
                                  }`}
                                  title={p.is_blocked ? 'Buka Blokir' : 'Blokir Akun'}
                                >
                                  {p.is_blocked ? (
                                    <Unlock className="w-3.5 h-3.5" />
                                  ) : (
                                    <Ban className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1 text-xs text-slate-600">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="tabular-nums">
                      Menampilkan <strong>{startItemNum}</strong>–<strong>{endItemNum}</strong> dari{' '}
                      <strong>{filtered.length}</strong> peserta
                    </span>
                    <select
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setPage(1);
                      }}
                      aria-label="Jumlah baris per halaman"
                      className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                    >
                      <option value={25}>25 / hal</option>
                      <option value={50}>50 / hal</option>
                      <option value={100}>100 / hal</option>
                    </select>
                  </div>
                  {totalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        aria-label="Halaman sebelumnya"
                        className="min-h-[36px] sm:min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-45"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Sebelumnya</span>
                      </button>
                      <span className="px-2 text-[11px] font-bold tabular-nums">
                        {safePage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        aria-label="Halaman berikutnya"
                        className="min-h-[36px] sm:min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-45"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </>
      )}

      {/* Modal Cetak PDF Absensi Peserta per Ruang */}
      {attModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cbt-att-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAttModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            ref={attModalRef}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
              <div>
                <h2 id="cbt-att-modal-title" className="text-sm font-bold text-slate-900">
                  Cetak PDF Absensi per Ruang Ujian
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Format Daftar Hadir TTD Fisik (1 ruang mulai di halaman baru).
                </p>
              </div>
              <button
                type="button"
                disabled={printingAtt}
                onClick={closeAttModal}
                aria-label="Tutup modal cetak absensi"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePrintAttendancePdf} className="flex flex-col flex-1 min-h-0">
              <div className="p-5 space-y-3.5 overflow-y-auto flex-1 text-xs">
                {!examPeriodId && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px]">
                    Tip: Pilih <strong>Periode Ujian</strong> pada filter halaman terlebih dahulu
                    agar nama Ruang &amp; Nomor Kursi terisi otomatis dari DB-1.
                  </div>
                )}
                {attError && (
                  <div
                    role="alert"
                    className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-medium"
                  >
                    {attError}
                  </div>
                )}
                <div>
                  <label
                    htmlFor="att-room-select"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Pilih Ruang Ujian
                  </label>
                  <select
                    id="att-room-select"
                    value={attSelectedRoom}
                    onChange={(e) => setAttSelectedRoom(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  >
                    <option value="">
                      Semua Ruang ({availableRooms.length} grup ruang — Multi-Halaman)
                    </option>
                    {availableRooms.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="att-subject-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Mata Pelajaran (Opsional)
                  </label>
                  <input
                    id="att-subject-input"
                    type="text"
                    value={attSubjectLabel}
                    onChange={(e) => setAttSubjectLabel(e.target.value)}
                    placeholder="Kosongkan untuk diisi tulis tangan"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label
                    htmlFor="att-date-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Hari / Tanggal Ujian (Opsional)
                  </label>
                  <input
                    id="att-date-input"
                    type="text"
                    value={attDateLabel}
                    onChange={(e) => setAttDateLabel(e.target.value)}
                    placeholder="Contoh: Senin, 08 Desember 2026"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={printingAtt}
                  onClick={closeAttModal}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white font-semibold text-xs text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={printingAtt}
                  aria-busy={printingAtt || undefined}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {printingAtt ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Printer className="w-3.5 h-3.5" />
                  )}
                  <span>{printingAtt ? 'Menyiapkan PDF...' : 'Unduh PDF Absensi'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Edit / Buat Akun CBT */}
      {editTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cbt-edit-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeEditModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            ref={editModalRef}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 id="cbt-edit-modal-title" className="text-sm font-bold text-slate-900">
                  Kelola Akun CBT Siswa
                </h2>
                <p className="text-xs text-slate-500 truncate">{editTarget.full_name}</p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={closeEditModal}
                aria-label="Tutup modal kelola akun"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="flex flex-col flex-1 min-h-0">
              <div className="p-5 space-y-3.5 overflow-y-auto flex-1">
                {editSubmitError && (
                  <div
                    role="alert"
                    className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium"
                  >
                    {editSubmitError}
                  </div>
                )}
                {!(editTarget.expected_username || editTarget.username) && (
                  <div
                    role="alert"
                    className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px]"
                  >
                    NISN siswa belum diisi di data induk siswa. Lengkapi NISN terlebih dahulu
                    sebelum membuat/mengubah akun CBT.
                  </div>
                )}
                <div>
                  <label
                    htmlFor="edit-username-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Username CBT (Terkunci Format S-[NISN])
                  </label>
                  <input
                    id="edit-username-input"
                    type="text"
                    readOnly
                    aria-invalid={Boolean(editFormErrors.username) || undefined}
                    value={editTarget.expected_username || editTarget.username || 'NISN siswa belum diisi'}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-slate-100 text-slate-700 px-3 py-1.5 text-xs font-mono cursor-not-allowed"
                  />
                  <FormFieldFeedback error={editFormErrors.username} />
                </div>
                <div>
                  <label
                    htmlFor="edit-participant-no-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Nomor Peserta Ujian
                  </label>
                  <input
                    id="edit-participant-no-input"
                    type="text"
                    maxLength={50}
                    aria-invalid={Boolean(editFormErrors.participantNumber) || undefined}
                    value={editParticipantNo}
                    onChange={(e) => {
                      setEditParticipantNo(e.target.value);
                      if (editFormErrors.participantNumber) {
                        setEditFormErrors((prev) => ({ ...prev, participantNumber: undefined }));
                      }
                    }}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                  <FormFieldFeedback error={editFormErrors.participantNumber} />
                </div>
                <div>
                  <label
                    htmlFor="edit-password-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Password Baru{' '}
                    {editTarget.has_account
                      ? '(Kosongkan jika tidak diubah)'
                      : '(Otomatis 10 karakter jika kosong)'}
                  </label>
                  <input
                    id="edit-password-input"
                    type="text"
                    maxLength={32}
                    aria-invalid={Boolean(editFormErrors.password) || undefined}
                    value={editPassword}
                    onChange={(e) => {
                      setEditPassword(e.target.value);
                      if (editFormErrors.password) {
                        setEditFormErrors((prev) => ({ ...prev, password: undefined }));
                      }
                    }}
                    placeholder="Contoh otomatis: A7K9M2P4R*"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                  <FormFieldFeedback
                    error={editFormErrors.password}
                    hint="Jika diisi manual, gunakan 4–32 karakter."
                  />
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={closeEditModal}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy || !(editTarget.expected_username || editTarget.username)}
                  aria-busy={busy || undefined}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Simpan Akun</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Aksi (Pengganti window.confirm) */}
      {confirmDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cbt-confirm-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) {
              setConfirmDialog(null);
              setConfirmBlockReason('');
            }
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            ref={confirmModalRef}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
              <h2 id="cbt-confirm-modal-title" className="text-sm font-extrabold text-slate-900">
                {confirmDialog.title}
              </h2>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmDialog(null);
                  setConfirmBlockReason('');
                }}
                aria-label="Tutup dialog konfirmasi"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmDialogSubmit} className="flex flex-col flex-1 min-h-0">
              <div className="p-5 space-y-3.5 overflow-y-auto flex-1 text-xs">
                <p className="text-slate-600 leading-relaxed">{confirmDialog.description}</p>
                {confirmDialog.kind === 'TOGGLE_BLOCK' && confirmDialog.isBlocked && (
                  <div>
                    <label
                      htmlFor="confirm-block-reason"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Alasan Pemblokiran (Opsional)
                    </label>
                    <input
                      id="confirm-block-reason"
                      type="text"
                      maxLength={250}
                      value={confirmBlockReason}
                      onChange={(e) => setConfirmBlockReason(e.target.value)}
                      placeholder="Contoh: Administrasi belum selesai atau pelanggaran tata tertib"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                    />
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setConfirmDialog(null);
                    setConfirmBlockReason('');
                  }}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  aria-busy={busy || undefined}
                  className={`w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                    confirmDialog.tone === 'danger'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{confirmDialog.confirmLabel}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
