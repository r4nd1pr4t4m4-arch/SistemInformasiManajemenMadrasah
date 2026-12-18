'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Loader2,
  Lock,
  LogIn,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  downloadKelulusanTemplateExcel,
  exportKelulusanExcel,
  exportKelulusanPdf,
} from '@/lib/layanan/kelulusan-export';
import { computeGraduationPredicate } from '@/lib/layanan/wib';
import {
  DEFAULT_PREDICATE_RULES,
  type KelulusanPeriod,
  type KelulusanStatus,
  type KelulusanStudent,
  type PredicateRule,
} from '@/lib/layanan/types';

interface PermissionsState {
  canManage: boolean;
  canViewAll: boolean;
  canDeletePermanent: boolean;
  isHomeroomOnly: boolean;
  homeroomClassIds: string[];
}

interface ClassroomOption {
  id: string;
  name: string;
  grade_level: number;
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
  canManage: false,
  canViewAll: false,
  canDeletePermanent: false,
  isHomeroomOnly: false,
  homeroomClassIds: [],
};

function toWibDatetimeLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return wib.toISOString().slice(0, 16);
}

function fromWibDatetimeLocalInput(localVal: string): string {
  if (!localVal) return '';
  return `${localVal}:00+07:00`;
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

function getStatusBadgeClass(status: KelulusanStatus): string {
  if (status === 'LULUS') return 'bg-emerald-100 text-emerald-800';
  if (status === 'DITUNDA') return 'bg-amber-100 text-amber-800';
  return 'bg-rose-100 text-rose-800';
}

export function KelulusanPortalClient() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [studentsError, setStudentsError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const periodsAbortRef = useRef<AbortController | null>(null);
  const studentsAbortRef = useRef<AbortController | null>(null);
  const syncAbortRef = useRef<AbortController | null>(null);

  const [periods, setPeriods] = useState<KelulusanPeriod[]>([]);
  const [institutionName, setInstitutionName] = useState<string>('Madrasah');
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>('');
  const [students, setStudents] = useState<KelulusanStudent[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [busyPeriodAction, setBusyPeriodAction] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<PermissionsState>(DEFAULT_PERMISSIONS);

  // Filters & Pagination
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [classFilter, setClassFilter] = useState('');
  const [checkedFilter, setCheckedFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // Period Modal
  const [showPeriodModal, setShowPeriodModal] = useState(false);
  const [editingPeriod, setEditingPeriod] = useState<KelulusanPeriod | null>(null);
  const [periodModalError, setPeriodModalError] = useState<string | null>(null);
  const [pTitle, setPTitle] = useState('');
  const [pYear, setPYear] = useState('');
  const [pOpenAt, setPOpenAt] = useState('');
  const [pCloseAt, setPCloseAt] = useState('');
  const [pIsActive, setPIsActive] = useState(true);
  const [pWelcome, setPWelcome] = useState('');
  const [pNotice, setPNotice] = useState('');
  const [pPassMsg, setPPassMsg] = useState('');
  const [pFailMsg, setPFailMsg] = useState('');
  const [pPendingIntro, setPPendingIntro] = useState('');
  const [pRules, setPRules] = useState<PredicateRule[]>(DEFAULT_PREDICATE_RULES);
  const [savingPeriod, setSavingPeriod] = useState(false);

  // Student Modal
  const [showStudentModal, setShowStudentModal] = useState(false);
  const [editingStudent, setEditingStudent] = useState<KelulusanStudent | null>(null);
  const [studentModalError, setStudentModalError] = useState<string | null>(null);
  const [sNisn, setSNisn] = useState('');
  const [sNis, setSNis] = useState('');
  const [sExamNumber, setSExamNumber] = useState('');
  const [sFullName, setSFullName] = useState('');
  const [sClassName, setSClassName] = useState('');
  const [sStatus, setSStatus] = useState<KelulusanStatus>('LULUS');
  const [sPendingReason, setSPendingReason] = useState('');
  const [sAverageScore, setSAverageScore] = useState('');
  const [sPredicate, setSPredicate] = useState('');
  const [sNote, setSNote] = useState('');
  const [savingStudent, setSavingStudent] = useState(false);

  // Sync Modal
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [loadingClassrooms, setLoadingClassrooms] = useState(false);
  const [syncModalError, setSyncModalError] = useState<string | null>(null);
  const [classrooms, setClassrooms] = useState<ClassroomOption[]>([]);
  const [selectedClassroomIds, setSelectedClassroomIds] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);

  // Confirm Dialog
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Import Excel
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ type, message });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4500);
  }, []);

  const closePeriodModal = useCallback(() => {
    if (savingPeriod) return;
    setShowPeriodModal(false);
    setEditingPeriod(null);
    setPeriodModalError(null);
  }, [savingPeriod]);

  const closeStudentModal = useCallback(() => {
    if (savingStudent) return;
    setShowStudentModal(false);
    setEditingStudent(null);
    setStudentModalError(null);
  }, [savingStudent]);

  const closeSyncModal = useCallback(() => {
    if (syncing) return;
    syncAbortRef.current?.abort();
    setShowSyncModal(false);
    setSyncModalError(null);
    setSelectedClassroomIds([]);
  }, [syncing]);

  const closeConfirmDialog = useCallback(() => {
    if (confirmBusy) return;
    setConfirmDialog(null);
  }, [confirmBusy]);

  const handleAuthStatus = useCallback(
    (status: number, serverError?: string): boolean => {
      if (status === 401) {
        setSessionExpired(true);
        setPeriods([]);
        setStudents([]);
        setPermissions(DEFAULT_PERMISSIONS);
        setShowPeriodModal(false);
        setShowStudentModal(false);
        setShowSyncModal(false);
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

  // Cleanup saat unmount
  useEffect(() => {
    return () => {
      periodsAbortRef.current?.abort();
      studentsAbortRef.current?.abort();
      syncAbortRef.current?.abort();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Body scroll lock & Escape key untuk seluruh modal
  const hasOpenModal = Boolean(
    showPeriodModal || showStudentModal || showSyncModal || confirmDialog
  );

  useEffect(() => {
    if (!hasOpenModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmDialog) {
        closeConfirmDialog();
      } else if (showStudentModal) {
        closeStudentModal();
      } else if (showSyncModal) {
        closeSyncModal();
      } else if (showPeriodModal) {
        closePeriodModal();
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
    showStudentModal,
    showSyncModal,
    showPeriodModal,
    closeConfirmDialog,
    closeStudentModal,
    closeSyncModal,
    closePeriodModal,
  ]);

  const fetchPeriods = useCallback(async () => {
    periodsAbortRef.current?.abort();
    const controller = new AbortController();
    periodsAbortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/layanan/kelulusan/periods', {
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
        setError(data.error || 'Gagal memuat periode kelulusan.');
        setPeriods([]);
        if (res.status === 403) {
          setPermissions(DEFAULT_PERMISSIONS);
        }
      } else {
        setSessionExpired(false);
        const list: KelulusanPeriod[] = data.periods || [];
        setPeriods(list);
        if (data.institution?.name) setInstitutionName(data.institution.name);
        setPermissions(data.permissions || DEFAULT_PERMISSIONS);
        setSelectedPeriodId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : list[0]?.id || ''
        );
      }
    } catch {
      if (!controller.signal.aborted) {
        setError('Terjadi kesalahan jaringan saat memuat periode.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [handleAuthStatus]);

  const fetchStudents = useCallback(
    async (periodId: string) => {
      studentsAbortRef.current?.abort();
      if (!periodId) {
        setStudents([]);
        setStudentsError(null);
        return;
      }
      const controller = new AbortController();
      studentsAbortRef.current = controller;

      setLoadingStudents(true);
      setStudentsError(null);
      try {
        const res = await fetch(
          `/api/layanan/kelulusan/students?periodId=${encodeURIComponent(periodId)}`,
          { cache: 'no-store', signal: controller.signal }
        );
        const data = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;

        if (res.status === 401) {
          handleAuthStatus(401);
          return;
        }
        if (!res.ok) {
          setStudentsError(data.error || 'Gagal memuat daftar peserta kelulusan.');
          setStudents([]);
        } else {
          setStudents(data.students || []);
          setPage(1);
        }
      } catch {
        if (!controller.signal.aborted) {
          setStudentsError('Terjadi kesalahan jaringan saat memuat daftar peserta.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingStudents(false);
        }
      }
    },
    [handleAuthStatus]
  );

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchPeriods();
    }, 0);
    return () => window.clearTimeout(t);
  }, [fetchPeriods]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchStudents(selectedPeriodId);
    }, 0);
    return () => window.clearTimeout(t);
  }, [selectedPeriodId, fetchStudents]);

  const selectedPeriod = useMemo(
    () => periods.find((p) => p.id === selectedPeriodId) || null,
    [periods, selectedPeriodId]
  );

  const distinctClasses = useMemo(
    () => Array.from(new Set(students.map((s) => s.class_name))).sort(),
    [students]
  );

  const filteredStudents = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return students.filter((s) => {
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (classFilter && s.class_name !== classFilter) return false;
      if (checkedFilter === 'CHECKED' && s.check_count === 0) return false;
      if (checkedFilter === 'UNCHECKED' && s.check_count > 0) return false;
      if (q) {
        const hay =
          `${s.full_name} ${s.nisn} ${s.nis || ''} ${s.exam_number || ''} ${s.class_name} ${s.verification_code}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [students, searchQ, statusFilter, classFilter, checkedFilter]);

  const hasActiveFilters = Boolean(
    searchQ.trim() || statusFilter !== 'ALL' || classFilter || checkedFilter !== 'ALL'
  );

  const resetFilters = () => {
    setSearchQ('');
    setStatusFilter('ALL');
    setClassFilter('');
    setCheckedFilter('ALL');
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedStudents = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, safePage, pageSize]);

  const summary = useMemo(() => {
    const total = students.length;
    const lulus = students.filter((s) => s.status === 'LULUS').length;
    const tidakLulus = students.filter((s) => s.status === 'TIDAK_LULUS').length;
    const ditunda = students.filter((s) => s.status === 'DITUNDA').length;
    const checked = students.filter((s) => s.check_count > 0).length;
    const pct = total > 0 ? Math.round((checked / total) * 100) : 0;
    return { total, lulus, tidakLulus, ditunda, checked, pct };
  }, [students]);

  const openCreatePeriodModal = () => {
    if (!permissions.canManage) {
      showToast('Anda tidak memiliki izin membuat periode kelulusan.', 'error');
      return;
    }
    setEditingPeriod(null);
    setPeriodModalError(null);
    const nowYear = new Date().getFullYear();
    setPTitle(`Pengumuman Kelulusan Tahun Pelajaran ${nowYear - 1}/${nowYear}`);
    setPYear(`${nowYear - 1}/${nowYear}`);
    setPOpenAt(toWibDatetimeLocalInput(new Date().toISOString()));
    setPCloseAt('');
    setPIsActive(true);
    setPWelcome(
      'Selamat datang di laman resmi Pengumuman Kelulusan. Masukkan NISN Anda untuk melihat hasil kelulusan.'
    );
    setPNotice(
      'Dihimbau kepada seluruh peserta didik untuk merayakan kelulusan dengan penuh rasa syukur, tertib, serta tidak melakukan aksi konvoi maupun corat-coret seragam.'
    );
    setPPassMsg(
      'Selamat atas kelulusan Anda! Semoga ilmu yang diperoleh menjadi berkah dan pembuka jalan menuju masa depan yang gemilang.'
    );
    setPFailMsg(
      'Tetap semangat dan jangan berkecil hati. Silakan menghubungi Wali Kelas atau bagian Kurikulum madrasah untuk informasi pendampingan lebih lanjut.'
    );
    setPPendingIntro(
      'Pengumuman kelulusan Anda saat ini masih berstatus DITUNDA. Mohon segera menindaklanjuti keterangan berikut ini.'
    );
    setPRules(DEFAULT_PREDICATE_RULES.map((r) => ({ ...r })));
    setShowPeriodModal(true);
  };

  const openEditPeriodModal = (p: KelulusanPeriod) => {
    if (!permissions.canManage) {
      showToast('Anda tidak memiliki izin mengubah periode kelulusan.', 'error');
      return;
    }
    setEditingPeriod(p);
    setPeriodModalError(null);
    setPTitle(p.title);
    setPYear(p.academic_year_label);
    setPOpenAt(toWibDatetimeLocalInput(p.open_at));
    setPCloseAt(toWibDatetimeLocalInput(p.close_at));
    setPIsActive(p.is_active);
    setPWelcome(p.welcome_message);
    setPNotice(p.announcement_notice);
    setPPassMsg(p.pass_message);
    setPFailMsg(p.fail_message);
    setPPendingIntro(p.pending_intro_message);
    setPRules(
      Array.isArray(p.predicate_rules_json) && p.predicate_rules_json.length > 0
        ? p.predicate_rules_json.map((r) => ({ ...r }))
        : DEFAULT_PREDICATE_RULES.map((r) => ({ ...r }))
    );
    setShowPeriodModal(true);
  };

  const handleSavePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPeriod) return;
    if (!permissions.canManage) {
      setPeriodModalError('Anda tidak memiliki izin menyimpan periode kelulusan.');
      return;
    }

    const trimmedTitle = pTitle.trim();
    const trimmedYear = pYear.trim();
    if (!trimmedTitle || !trimmedYear || !pOpenAt) {
      setPeriodModalError('Judul periode, Tahun Pelajaran, dan Waktu Buka wajib diisi.');
      return;
    }
    const openIso = fromWibDatetimeLocalInput(pOpenAt);
    const closeIso = pCloseAt ? fromWibDatetimeLocalInput(pCloseAt) : null;
    if (closeIso && new Date(closeIso).getTime() <= new Date(openIso).getTime()) {
      setPeriodModalError('Waktu Tutup harus lebih akhir daripada Waktu Buka.');
      return;
    }
    for (const r of pRules) {
      if (r.label.trim() && r.max < r.min) {
        setPeriodModalError(`Rentang nilai predikat "${r.label}" tidak valid (Max < Min).`);
        return;
      }
    }

    setPeriodModalError(null);
    setSavingPeriod(true);
    try {
      const payload = {
        id: editingPeriod?.id,
        action: editingPeriod ? 'update' : undefined,
        title: trimmedTitle,
        academicYearLabel: trimmedYear,
        openAt: openIso,
        closeAt: closeIso,
        isActive: pIsActive,
        welcomeMessage: pWelcome.trim(),
        announcementNotice: pNotice.trim(),
        passMessage: pPassMsg.trim(),
        failMessage: pFailMsg.trim(),
        pendingIntroMessage: pPendingIntro.trim(),
        predicateRules: pRules,
      };
      const res = await fetch('/api/layanan/kelulusan/periods', {
        method: editingPeriod ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        setPeriodModalError(data.error || 'Gagal menyimpan periode.');
      } else {
        setShowPeriodModal(false);
        setEditingPeriod(null);
        setPeriodModalError(null);
        showToast(editingPeriod ? 'Pengaturan periode diperbarui.' : 'Periode baru berhasil dibuat.');
        await fetchPeriods();
        if (data.period?.id) setSelectedPeriodId(data.period.id);
      }
    } catch {
      setPeriodModalError('Terjadi kesalahan jaringan saat menyimpan periode.');
    } finally {
      setSavingPeriod(false);
    }
  };

  const handlePeriodStatusAction = async (id: string, action: 'activate' | 'archive') => {
    if (!permissions.canManage || busyPeriodAction) return;
    setBusyPeriodAction(`${action}:${id}`);
    try {
      const res = await fetch('/api/layanan/kelulusan/periods', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        showToast(data.error || 'Gagal mengubah status periode.', 'error');
      } else {
        showToast(
          action === 'activate'
            ? 'Periode diaktifkan di halaman publik.'
            : 'Periode ditutup & diarsipkan.'
        );
        void fetchPeriods();
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat mengubah status periode.', 'error');
    } finally {
      setBusyPeriodAction(null);
    }
  };

  const requestDeletePeriod = (p: KelulusanPeriod) => {
    if (!permissions.canDeletePermanent) {
      showToast('Hapus permanen periode hanya diperbolehkan untuk Admin.', 'error');
      return;
    }
    setConfirmDialog({
      title: `Hapus Permanen Periode?`,
      description: `Periode "${p.title}" (${p.academic_year_label}) beserta seluruh data pesertanya akan dihapus permanen. Aksi ini tidak dapat dibatalkan.`,
      confirmLabel: 'Ya, Hapus Permanen',
      onConfirm: async () => {
        try {
          const res = await fetch(
            `/api/layanan/kelulusan/periods?id=${encodeURIComponent(p.id)}`,
            { method: 'DELETE' }
          );
          const data = await res.json().catch(() => ({}));
          if (handleAuthStatus(res.status, data.error)) return;
          if (!res.ok) {
            showToast(data.error || 'Gagal menghapus periode.', 'error');
          } else {
            showToast('Periode berhasil dihapus permanen.');
            void fetchPeriods();
          }
        } catch {
          showToast('Terjadi kesalahan jaringan saat menghapus periode.', 'error');
        }
      },
    });
  };

  const openSyncModal = async () => {
    if (!permissions.canManage) {
      showToast('Anda tidak memiliki izin melakukan sinkronisasi siswa.', 'error');
      return;
    }
    syncAbortRef.current?.abort();
    const controller = new AbortController();
    syncAbortRef.current = controller;

    setSelectedClassroomIds([]);
    setSyncModalError(null);
    setClassrooms([]);
    setLoadingClassrooms(true);
    setShowSyncModal(true);
    try {
      const res = await fetch('/api/layanan/kelulusan/sync', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        setSyncModalError(data.error || 'Gagal memuat daftar kelas dari DB utama.');
      } else {
        setClassrooms(data.classrooms || []);
      }
    } catch {
      if (!controller.signal.aborted) {
        setSyncModalError('Terjadi kesalahan jaringan saat memuat daftar kelas.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoadingClassrooms(false);
      }
    }
  };

  const handleRunSync = async () => {
    if (!permissions.canManage || !selectedPeriodId || selectedClassroomIds.length === 0 || syncing) {
      return;
    }
    setSyncModalError(null);
    setSyncing(true);
    try {
      const res = await fetch('/api/layanan/kelulusan/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodId: selectedPeriodId,
          classroomIds: selectedClassroomIds,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        setSyncModalError(data.error || 'Gagal sinkronisasi data siswa.');
      } else {
        setShowSyncModal(false);
        setSelectedClassroomIds([]);
        showToast(
          `Sync selesai: ${data.insertedCount} siswa baru ditambahkan, ${data.updatedPhotoCount} foto/kelas diperbarui${
            data.skippedNoNisn ? `, ${data.skippedNoNisn} dilewati tanpa NISN` : ''
          }.`
        );
        void fetchStudents(selectedPeriodId);
      }
    } catch {
      setSyncModalError('Terjadi kesalahan jaringan saat sinkronisasi siswa.');
    } finally {
      setSyncing(false);
    }
  };

  const handleImportExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!permissions.canManage || !file || !selectedPeriodId || importing) return;

    setImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      if (!wb.SheetNames.length) {
        showToast('File Excel tidak memiliki lembar kerja (sheet).', 'error');
        return;
      }
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      if (rawRows.length === 0) {
        showToast('File Excel kosong. Pastikan data peserta sudah terisi.', 'error');
        return;
      }

      const mapped = rawRows.map((r) => ({
        nisn: r['NISN'] ?? r['nisn'] ?? '',
        nis: r['NIS'] ?? r['nis'] ?? '',
        examNumber: r['Nomor Peserta'] ?? r['No Peserta'] ?? r['exam_number'] ?? '',
        fullName: r['Nama Lengkap'] ?? r['Nama'] ?? r['full_name'] ?? '',
        className: r['Kelas'] ?? r['class_name'] ?? '',
        status: r['Status'] ?? r['status'] ?? 'LULUS',
        pendingReason: r['Alasan Ditunda'] ?? r['pending_reason'] ?? '',
        averageScore: r['Nilai Rata-Rata'] ?? r['Nilai'] ?? r['average_score'] ?? '',
        predicate: r['Predikat'] ?? r['predicate'] ?? '',
        studentNote: r['Catatan'] ?? r['student_note'] ?? '',
      }));

      const res = await fetch('/api/layanan/kelulusan/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodId: selectedPeriodId, rows: mapped }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        showToast(data.error || 'Gagal mengimpor file Excel.', 'error');
      } else {
        showToast(
          `Impor Excel selesai: ${data.inserted} baru, ${data.updated} diperbarui, ${data.skipped} dilewati.`
        );
        void fetchStudents(selectedPeriodId);
      }
    } catch {
      showToast('File Excel tidak dapat dibaca. Pastikan memakai template yang disediakan.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const openAddStudentModal = () => {
    if (!permissions.canManage) {
      showToast('Anda tidak memiliki izin menambahkan peserta kelulusan.', 'error');
      return;
    }
    setEditingStudent(null);
    setStudentModalError(null);
    setSNisn('');
    setSNis('');
    setSExamNumber('');
    setSFullName('');
    setSClassName('');
    setSStatus('LULUS');
    setSPendingReason('');
    setSAverageScore('');
    setSPredicate('');
    setSNote('');
    setShowStudentModal(true);
  };

  const openEditStudentModal = (s: KelulusanStudent) => {
    if (!permissions.canManage) {
      showToast('Anda tidak memiliki izin mengubah data peserta kelulusan.', 'error');
      return;
    }
    setEditingStudent(s);
    setStudentModalError(null);
    setSNisn(s.nisn);
    setSNis(s.nis || '');
    setSExamNumber(s.exam_number || '');
    setSFullName(s.full_name);
    setSClassName(s.class_name);
    setSStatus(s.status);
    setSPendingReason(s.pending_reason || '');
    setSAverageScore(
      s.average_score !== null && s.average_score !== undefined ? String(s.average_score) : ''
    );
    setSPredicate(s.predicate || '');
    setSNote(s.student_note || '');
    setShowStudentModal(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingStudent || !selectedPeriodId) return;
    if (!permissions.canManage) {
      setStudentModalError('Anda tidak memiliki izin menyimpan data peserta.');
      return;
    }

    const cleanedNisn = sNisn.replace(/\s+/g, '').trim();
    if (!/^\d{6,15}$/.test(cleanedNisn)) {
      setStudentModalError('Format NISN tidak valid (hanya angka, 6–15 digit).');
      return;
    }
    if (!sFullName.trim() || !sClassName.trim()) {
      setStudentModalError('Nama lengkap dan kelas peserta wajib diisi.');
      return;
    }
    if (sStatus === 'DITUNDA' && !sPendingReason.trim()) {
      setStudentModalError('Penjelasan alasan penundaan wajib diisi untuk status DITUNDA.');
      return;
    }
    if (sAverageScore.trim() !== '') {
      const scoreNum = Number(sAverageScore);
      if (!Number.isFinite(scoreNum) || scoreNum < 0 || scoreNum > 100) {
        setStudentModalError('Nilai rata-rata harus berada di antara 0 sampai 100.');
        return;
      }
    }

    setStudentModalError(null);
    setSavingStudent(true);
    try {
      const payload = {
        id: editingStudent?.id,
        periodId: selectedPeriodId,
        nisn: cleanedNisn,
        nis: sNis.trim(),
        examNumber: sExamNumber.trim(),
        fullName: sFullName.trim(),
        className: sClassName.trim(),
        status: sStatus,
        pendingReason: sPendingReason.trim(),
        averageScore: sAverageScore.trim(),
        predicate: sPredicate.trim(),
        studentNote: sNote.trim(),
      };
      const res = await fetch('/api/layanan/kelulusan/students', {
        method: editingStudent ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (handleAuthStatus(res.status, data.error)) return;
      if (!res.ok) {
        setStudentModalError(data.error || 'Gagal menyimpan data peserta.');
      } else {
        setShowStudentModal(false);
        setEditingStudent(null);
        setStudentModalError(null);
        showToast(editingStudent ? 'Data peserta diperbarui.' : 'Peserta baru ditambahkan.');
        void fetchStudents(selectedPeriodId);
      }
    } catch {
      setStudentModalError('Terjadi kesalahan jaringan saat menyimpan data peserta.');
    } finally {
      setSavingStudent(false);
    }
  };

  const requestDeleteStudent = (s: KelulusanStudent) => {
    if (!permissions.canDeletePermanent) {
      showToast('Hapus permanen peserta hanya diperbolehkan untuk Admin.', 'error');
      return;
    }
    setConfirmDialog({
      title: `Hapus Permanen Peserta?`,
      description: `Data kelulusan atas nama "${s.full_name}" (NISN: ${s.nisn}) akan dihapus permanen dari periode ini.`,
      confirmLabel: 'Hapus Peserta',
      onConfirm: async () => {
        try {
          const res = await fetch(
            `/api/layanan/kelulusan/students?id=${encodeURIComponent(s.id)}`,
            { method: 'DELETE' }
          );
          const data = await res.json().catch(() => ({}));
          if (handleAuthStatus(res.status, data.error)) return;
          if (!res.ok) {
            showToast(data.error || 'Gagal menghapus peserta.', 'error');
          } else {
            showToast('Peserta berhasil dihapus permanen.');
            void fetchStudents(selectedPeriodId);
          }
        } catch {
          showToast('Terjadi kesalahan jaringan saat menghapus peserta.', 'error');
        }
      },
    });
  };

  const handleExportPdf = () => {
    if (!selectedPeriod) return;
    if (filteredStudents.length === 0) {
      showToast('Tidak ada data peserta sesuai filter untuk diekspor.', 'error');
      return;
    }
    try {
      exportKelulusanPdf({
        students: filteredStudents,
        periodTitle: selectedPeriod.title,
        academicYearLabel: selectedPeriod.academic_year_label,
        institutionName,
      });
    } catch {
      showToast('Gagal mengekspor PDF rekap kelulusan.', 'error');
    }
  };

  const handleExportExcel = () => {
    if (!selectedPeriod) return;
    if (filteredStudents.length === 0) {
      showToast('Tidak ada data peserta sesuai filter untuk diekspor.', 'error');
      return;
    }
    try {
      exportKelulusanExcel(filteredStudents, selectedPeriod.title);
    } catch {
      showToast('Gagal mengekspor Excel rekap kelulusan.', 'error');
    }
  };

  const autoPredicatePreview = useMemo(() => {
    if (!sAverageScore.trim()) return null;
    const num = Number(sAverageScore);
    if (!Number.isFinite(num)) return null;
    return computeGraduationPredicate(num, selectedPeriod?.predicate_rules_json);
  }, [sAverageScore, selectedPeriod?.predicate_rules_json]);

  return (
    <div className="space-y-5 min-w-0 max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 flex items-center gap-2">
              <GraduationCap className="w-6 h-6 text-emerald-600 shrink-0" />
              <span>Pengumuman Kelulusan</span>
            </h1>
            {!loading && !sessionExpired && !permissions.canManage && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                <Lock className="w-3 h-3" />
                {permissions.isHomeroomOnly ? 'Wali Kelas (Hanya Lihat)' : 'Mode Hanya Lihat'}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {permissions.isHomeroomOnly
              ? 'Monitoring status kelulusan & progres pengecekan siswa kelas binaan Anda.'
              : 'Kelola periode kelulusan, tarik siswa dari DB utama, impor Excel, dan pantau progres pengecekan.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissions.canManage && !sessionExpired && (
            <button
              type="button"
              onClick={openCreatePeriodModal}
              className="inline-flex items-center gap-1.5 min-h-[38px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl shadow-xs transition"
            >
              <Plus className="w-4 h-4" />
              Buat Periode Baru
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchPeriods()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 min-h-[38px] bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-200 text-slate-700 text-xs font-semibold px-3 py-2 rounded-xl transition"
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
              <strong>Sesi Login Berakhir:</strong> Silakan login kembali untuk melanjutkan pengelolaan Pengumuman Kelulusan.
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

      {error && !sessionExpired && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-center justify-between gap-3"
        >
          <span className="break-words">{error}</span>
          <button
            type="button"
            onClick={() => void fetchPeriods()}
            className="shrink-0 text-xs font-bold px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {loading ? (
        <div className="p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Memuat data periode kelulusan...
        </div>
      ) : sessionExpired ? null : periods.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center space-y-3">
          <GraduationCap className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-700">Belum ada periode Pengumuman Kelulusan.</p>
          {permissions.canManage && (
            <button
              type="button"
              onClick={openCreatePeriodModal}
              className="inline-flex items-center gap-1.5 min-h-[38px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2 rounded-xl"
            >
              <Plus className="w-4 h-4" />
              Buat Periode Pertama
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Period Selector Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 min-w-0">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 min-w-0 flex-1">
              <select
                value={selectedPeriodId}
                aria-label="Pilih Periode Kelulusan"
                onChange={(e) => {
                  setSelectedPeriodId(e.target.value);
                  setClassFilter('');
                  setPage(1);
                }}
                className="w-full sm:w-auto max-w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-900"
              >
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.academic_year_label}){' '}
                    {p.is_active ? '— AKTIF' : p.is_archived ? '— ARSIP' : '— NONAKTIF'}
                  </option>
                ))}
              </select>

              {selectedPeriod && (
                <div className="text-xs text-slate-600">
                  Buka: <strong>{formatWib(selectedPeriod.open_at)}</strong>
                  {selectedPeriod.close_at && (
                    <>
                      {' '}
                      • Tutup: <strong>{formatWib(selectedPeriod.close_at)}</strong>
                    </>
                  )}
                </div>
              )}
            </div>

            {selectedPeriod && permissions.canManage && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openEditPeriodModal(selectedPeriod)}
                  className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition"
                >
                  <Settings className="w-3.5 h-3.5" />
                  Atur Periode
                </button>
                {!selectedPeriod.is_active && (
                  <button
                    type="button"
                    disabled={Boolean(busyPeriodAction)}
                    onClick={() => void handlePeriodStatusAction(selectedPeriod.id, 'activate')}
                    className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition"
                  >
                    {busyPeriodAction === `activate:${selectedPeriod.id}` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    Aktifkan
                  </button>
                )}
                {!selectedPeriod.is_archived && (
                  <button
                    type="button"
                    disabled={Boolean(busyPeriodAction)}
                    onClick={() => void handlePeriodStatusAction(selectedPeriod.id, 'archive')}
                    className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 disabled:opacity-50 border border-amber-200 text-amber-800 text-xs font-semibold transition"
                  >
                    {busyPeriodAction === `archive:${selectedPeriod.id}` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Archive className="w-3.5 h-3.5" />
                    )}
                    Tutup / Arsipkan
                  </button>
                )}
                {permissions.canDeletePermanent && (
                  <button
                    type="button"
                    onClick={() => requestDeletePeriod(selectedPeriod)}
                    className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition"
                    title="Hapus Permanen Periode (Admin)"
                    aria-label="Hapus permanen periode"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* KPI Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="text-[11px] font-semibold text-slate-500">Total Peserta</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">{summary.total}</div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5">
              <div className="text-[11px] font-semibold text-emerald-700">Lulus</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">{summary.lulus}</div>
            </div>
            <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-3.5">
              <div className="text-[11px] font-semibold text-rose-700">Tidak Lulus</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {summary.tidakLulus}
              </div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5">
              <div className="text-[11px] font-semibold text-amber-700">Ditunda</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">{summary.ditunda}</div>
            </div>
            <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-3.5 col-span-2 sm:col-span-1">
              <div className="text-[11px] font-semibold text-sky-700">Sudah Mengecek</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {summary.checked}{' '}
                <span className="text-xs font-bold text-sky-700">({summary.pct}%)</span>
              </div>
            </div>
          </div>

          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {permissions.canManage && (
                <>
                  <button
                    type="button"
                    onClick={() => void openSyncModal()}
                    className="inline-flex items-center gap-1.5 min-h-[38px] bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl transition"
                  >
                    <Users className="w-3.5 h-3.5" />
                    Tarik dari DB Utama (Sync)
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={importing}
                    className="inline-flex items-center gap-1.5 min-h-[38px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-3.5 py-2 rounded-xl transition"
                  >
                    {importing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    Impor Excel
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={handleImportExcelFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={downloadKelulusanTemplateExcel}
                    className="inline-flex items-center gap-1.5 min-h-[38px] bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold px-3 py-2 rounded-xl transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Template Excel
                  </button>
                  <button
                    type="button"
                    onClick={openAddStudentModal}
                    className="inline-flex items-center gap-1.5 min-h-[38px] bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold px-3 py-2 rounded-xl transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Manual
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={loadingStudents}
                className="inline-flex items-center gap-1.5 min-h-[38px] bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold px-3 py-2 rounded-xl transition"
              >
                <FileText className="w-3.5 h-3.5" />
                Ekspor PDF
              </button>
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={loadingStudents}
                className="inline-flex items-center gap-1.5 min-h-[38px] bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-bold px-3 py-2 rounded-xl transition"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Ekspor Excel
              </button>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5 min-w-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 min-w-0">
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-semibold text-slate-600">Pencarian</label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQ}
                    onChange={(e) => {
                      setSearchQ(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Nama, NISN, NIS, no. peserta..."
                    className="w-full min-w-0 rounded-xl border border-slate-300 pl-8 pr-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-semibold text-slate-600">Kelas</label>
                <select
                  value={classFilter}
                  onChange={(e) => {
                    setClassFilter(e.target.value);
                    setPage(1);
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">Semua Kelas</option>
                  {distinctClasses.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-semibold text-slate-600">Status Kelulusan</label>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                >
                  <option value="ALL">Semua Status</option>
                  <option value="LULUS">Lulus</option>
                  <option value="TIDAK_LULUS">Tidak Lulus</option>
                  <option value="DITUNDA">Ditunda</option>
                </select>
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-semibold text-slate-600">Progres Pengecekan</label>
                <select
                  value={checkedFilter}
                  onChange={(e) => {
                    setCheckedFilter(e.target.value);
                    setPage(1);
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                >
                  <option value="ALL">Semua Progres Cek</option>
                  <option value="CHECKED">Sudah Mengecek</option>
                  <option value="UNCHECKED">Belum Mengecek</option>
                </select>
              </div>
            </div>
            {hasActiveFilters && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 text-xs">
                <span className="text-slate-500">
                  Menampilkan <strong>{filteredStudents.length}</strong> dari{' '}
                  <strong>{students.length}</strong> peserta.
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

          {studentsError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 flex items-center justify-between gap-3"
            >
              <span className="break-words">{studentsError}</span>
              <button
                type="button"
                onClick={() => void fetchStudents(selectedPeriodId)}
                className="shrink-0 font-bold px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {/* Data Container: Mobile Cards + Desktop Table + Pagination */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            {loadingStudents ? (
              <div className="p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Memuat peserta kelulusan...
              </div>
            ) : filteredStudents.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Users className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-semibold text-slate-700">
                  Belum ada data peserta kelulusan pada periode/filter ini.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="text-xs font-semibold text-emerald-700 hover:underline"
                  >
                    Tampilkan semua peserta
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Mobile Responsive Cards (< md) */}
                <div className="md:hidden divide-y divide-slate-200">
                  {paginatedStudents.map((s) => (
                    <div key={s.id} className="p-4 space-y-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-slate-900 break-words">
                            {s.full_name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-600 break-all">
                            NISN: {s.nisn} {s.nis ? `• NIS: ${s.nis}` : ''}
                          </div>
                          {s.exam_number && (
                            <div className="text-[10px] text-slate-500 break-all">
                              No. Peserta: {s.exam_number}
                            </div>
                          )}
                        </div>
                        <span
                          className={`inline-flex shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${getStatusBadgeClass(s.status)}`}
                        >
                          {s.status}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 border border-slate-100 p-2.5">
                        <div>
                          <div className="text-[10px] text-slate-500">Kelas</div>
                          <div className="font-bold text-slate-800">{s.class_name}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">Nilai / Predikat</div>
                          <div className="font-bold text-slate-800">
                            {s.average_score ?? '-'} {s.predicate ? `(${s.predicate})` : ''}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">Kode QR</div>
                          <div className="font-mono text-[11px] text-emerald-700 break-all">
                            {s.verification_code}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">Progres Cek</div>
                          {s.check_count > 0 ? (
                            <div className="text-[11px] font-semibold text-sky-700">
                              Sudah ({s.check_count}x)
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-400">Belum Cek</div>
                          )}
                        </div>
                      </div>

                      {s.status === 'DITUNDA' && s.pending_reason && (
                        <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 break-words">
                          <strong>Alasan Ditunda:</strong> {s.pending_reason}
                        </p>
                      )}

                      {permissions.canManage && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => openEditStudentModal(s)}
                            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          {permissions.canDeletePermanent && (
                            <button
                              type="button"
                              onClick={() => requestDeleteStudent(s)}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Hapus
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3.5 py-3 font-semibold">Siswa & Identitas</th>
                        <th className="px-3.5 py-3 font-semibold">Kelas</th>
                        <th className="px-3.5 py-3 font-semibold">Status</th>
                        <th className="px-3.5 py-3 font-semibold">Nilai & Predikat</th>
                        <th className="px-3.5 py-3 font-semibold">Progres Cek</th>
                        {permissions.canManage && (
                          <th className="px-3.5 py-3 font-semibold text-right">Aksi</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedStudents.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50/70 align-top">
                          <td className="px-3.5 py-3">
                            <div className="font-bold text-slate-900">{s.full_name}</div>
                            <div className="text-[11px] font-mono text-slate-600">
                              NISN: {s.nisn} {s.nis ? `• NIS: ${s.nis}` : ''}
                            </div>
                            {s.exam_number && (
                              <div className="text-[10px] text-slate-500">
                                No. Peserta: {s.exam_number}
                              </div>
                            )}
                            <div className="text-[10px] font-mono text-emerald-700">
                              QR: {s.verification_code}
                            </div>
                          </td>
                          <td className="px-3.5 py-3 font-semibold text-slate-800 whitespace-nowrap">
                            {s.class_name}
                          </td>
                          <td className="px-3.5 py-3">
                            <span
                              className={`inline-flex px-2.5 py-0.5 rounded-full text-[10px] font-bold ${getStatusBadgeClass(s.status)}`}
                            >
                              {s.status}
                            </span>
                            {s.status === 'DITUNDA' && s.pending_reason && (
                              <p className="text-[11px] text-amber-800 mt-1 max-w-xs break-words">
                                {s.pending_reason}
                              </p>
                            )}
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            <div className="font-bold text-slate-900">
                              {s.average_score ?? '-'}
                            </div>
                            <div className="text-[11px] text-slate-500">{s.predicate || '-'}</div>
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            {s.check_count > 0 ? (
                              <div>
                                <span className="inline-flex px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-bold">
                                  Sudah ({s.check_count}x)
                                </span>
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  {formatWib(s.last_checked_at)}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">Belum Cek</span>
                            )}
                          </td>
                          {permissions.canManage && (
                            <td className="px-3.5 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditStudentModal(s)}
                                  className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition"
                                  title="Edit Peserta"
                                  aria-label={`Edit ${s.full_name}`}
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                {permissions.canDeletePermanent && (
                                  <button
                                    type="button"
                                    onClick={() => requestDeleteStudent(s)}
                                    className="p-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white transition"
                                    title="Hapus Permanen (Admin)"
                                    aria-label={`Hapus ${s.full_name}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                {filteredStudents.length > 0 && (
                  <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="text-slate-600">
                      Menampilkan <strong>{(safePage - 1) * pageSize + 1}</strong>–
                      <strong>{Math.min(safePage * pageSize, filteredStudents.length)}</strong> dari{' '}
                      <strong>{filteredStudents.length}</strong> peserta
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
        </>
      )}

      {/* MODAL BUAT / ATUR PERIODE */}
      {showPeriodModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="kelulusan-period-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closePeriodModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
        >
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 shrink-0">
              <h2
                id="kelulusan-period-modal-title"
                className="text-base font-bold text-slate-900 truncate"
              >
                {editingPeriod ? 'Atur Periode Pengumuman Kelulusan' : 'Buat Periode Kelulusan Baru'}
              </h2>
              <button
                type="button"
                onClick={closePeriodModal}
                disabled={savingPeriod}
                aria-label="Tutup modal periode"
                className="p-2 rounded-xl hover:bg-slate-100 disabled:opacity-40 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              id="kelulusan-period-form"
              onSubmit={handleSavePeriod}
              className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-4 text-xs"
            >
              {periodModalError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{periodModalError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">Judul Pengumuman *</label>
                  <input
                    required
                    maxLength={160}
                    value={pTitle}
                    onChange={(e) => setPTitle(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Tahun Pelajaran *</label>
                  <input
                    required
                    maxLength={32}
                    value={pYear}
                    onChange={(e) => setPYear(e.target.value)}
                    placeholder="2026/2027"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div className="flex items-end">
                  {!editingPeriod && (
                    <label className="flex items-center gap-2 font-semibold text-slate-700 pb-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pIsActive}
                        onChange={(e) => setPIsActive(e.target.checked)}
                      />
                      Jadikan periode aktif di halaman publik
                    </label>
                  )}
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Waktu Buka Resmi (WIB) *</label>
                  <input
                    type="datetime-local"
                    required
                    value={pOpenAt}
                    onChange={(e) => setPOpenAt(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Waktu Tutup Otomatis (WIB, Opsional)
                  </label>
                  <input
                    type="datetime-local"
                    value={pCloseAt}
                    onChange={(e) => setPCloseAt(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label className="font-semibold text-slate-700">Sambutan Pembuka</label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={pWelcome}
                    onChange={(e) => setPWelcome(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Himbauan Madrasah</label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={pNotice}
                    onChange={(e) => setPNotice(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Ucapan untuk Status LULUS</label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={pPassMsg}
                    onChange={(e) => setPPassMsg(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Pesan untuk Status TIDAK LULUS
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={pFailMsg}
                    onChange={(e) => setPFailMsg(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Pesan Pengantar Status DITUNDA
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={pPendingIntro}
                    onChange={(e) => setPPendingIntro(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              {/* Rentang Predikat Otomatis */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">
                    Aturan Rentang Nilai → Predikat Otomatis
                  </span>
                  <button
                    type="button"
                    onClick={() => setPRules((prev) => [...prev, { label: '', min: 0, max: 100 }])}
                    className="min-h-[30px] px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                  >
                    + Tambah Baris
                  </button>
                </div>
                {pRules.length === 0 ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-[11px] text-slate-500">
                    <span>Belum ada aturan predikat (aturan default akan diterapkan saat disimpan).</span>
                    <button
                      type="button"
                      onClick={() => setPRules(DEFAULT_PREDICATE_RULES.map((r) => ({ ...r })))}
                      className="shrink-0 font-semibold text-emerald-700 hover:underline"
                    >
                      Isi Default
                    </button>
                  </div>
                ) : (
                  pRules.map((r, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <input
                        maxLength={60}
                        placeholder="Predikat (mis. Sangat Baik)"
                        value={r.label}
                        onChange={(e) =>
                          setPRules((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x))
                          )
                        }
                        className="sm:col-span-5 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                      <div className="grid grid-cols-2 sm:contents gap-2">
                        <input
                          type="number"
                          step="0.01"
                          placeholder="Min"
                          value={r.min}
                          onChange={(e) =>
                            setPRules((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, min: Number(e.target.value) } : x))
                            )
                          }
                          className="sm:col-span-3 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                        />
                        <input
                          type="number"
                          step="0.01"
                          placeholder="Max"
                          value={r.max}
                          onChange={(e) =>
                            setPRules((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, max: Number(e.target.value) } : x))
                            )
                          }
                          className="sm:col-span-3 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setPRules((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label={`Hapus aturan predikat ${idx + 1}`}
                        className="sm:col-span-1 text-rose-600 hover:bg-rose-50 rounded-lg p-1.5 flex justify-end sm:justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </form>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3.5 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={closePeriodModal}
                disabled={savingPeriod}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                form="kelulusan-period-form"
                disabled={savingPeriod}
                className="inline-flex items-center gap-1.5 min-h-[38px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-5 py-2 rounded-xl"
              >
                {savingPeriod && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Simpan Periode
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL SYNC DARI DB UTAMA */}
      {showSyncModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="kelulusan-sync-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeSyncModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 shrink-0">
              <h3 id="kelulusan-sync-modal-title" className="text-base font-bold text-slate-900">
                Tarik Siswa dari DB Utama (Sync)
              </h3>
              <button
                type="button"
                onClick={closeSyncModal}
                disabled={syncing}
                aria-label="Tutup modal sinkronisasi"
                className="p-2 rounded-xl hover:bg-slate-100 disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-3">
              {syncModalError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
                >
                  {syncModalError}
                </div>
              )}

              <p className="text-xs text-slate-600">
                Pilih kelas tingkat akhir yang akan ditarik ke periode ini. Data pas foto profil siswa
                akan ikut disinkronkan secara otomatis tanpa menimpa nilai/status yang sudah Anda edit.
              </p>

              {classrooms.length > 0 && !loadingClassrooms && (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">
                    Terpilih: <strong>{selectedClassroomIds.length}</strong> / {classrooms.length} kelas
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedClassroomIds((prev) =>
                        prev.length === classrooms.length ? [] : classrooms.map((c) => c.id)
                      )
                    }
                    className="font-semibold text-indigo-700 hover:underline"
                  >
                    {selectedClassroomIds.length === classrooms.length
                      ? 'Batal Pilih Semua'
                      : 'Pilih Semua'}
                  </button>
                </div>
              )}

              <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                {loadingClassrooms ? (
                  <div className="p-5 text-xs text-slate-500 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Memuat daftar kelas...
                  </div>
                ) : classrooms.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500 text-center">
                    Tidak ada daftar kelas ditemukan.
                  </div>
                ) : (
                  classrooms.map((c) => (
                    <label
                      key={c.id}
                      className="flex items-center gap-2.5 px-3.5 py-2.5 text-xs cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={selectedClassroomIds.includes(c.id)}
                        onChange={(e) =>
                          setSelectedClassroomIds((prev) =>
                            e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)
                          )
                        }
                      />
                      <span className="font-semibold text-slate-800">{c.name}</span>
                      <span className="text-slate-400">Tingkat {c.grade_level}</span>
                    </label>
                  ))
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3.5 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={closeSyncModal}
                disabled={syncing}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleRunSync()}
                disabled={syncing || loadingClassrooms || selectedClassroomIds.length === 0}
                className="inline-flex items-center gap-1.5 min-h-[38px] bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold px-4 py-2 rounded-xl"
              >
                {syncing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Tarik Sekarang ({selectedClassroomIds.length} Kelas)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL TAMBAH / EDIT PESERTA */}
      {showStudentModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="kelulusan-student-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeStudentModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
        >
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 shrink-0">
              <h3 id="kelulusan-student-modal-title" className="text-base font-bold text-slate-900">
                {editingStudent ? 'Edit Peserta Kelulusan' : 'Tambah Peserta Manual'}
              </h3>
              <button
                type="button"
                onClick={closeStudentModal}
                disabled={savingStudent}
                aria-label="Tutup modal peserta"
                className="p-2 rounded-xl hover:bg-slate-100 disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              id="kelulusan-student-form"
              onSubmit={handleSaveStudent}
              className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-3 text-xs"
            >
              {studentModalError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{studentModalError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700">NISN *</label>
                  <input
                    required
                    inputMode="numeric"
                    maxLength={15}
                    value={sNisn}
                    onChange={(e) => setSNisn(e.target.value)}
                    placeholder="6–15 digit angka"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">NIS (Opsional)</label>
                  <input
                    maxLength={30}
                    value={sNis}
                    onChange={(e) => setSNis(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">Nama Lengkap *</label>
                  <input
                    required
                    maxLength={120}
                    value={sFullName}
                    onChange={(e) => setSFullName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Kelas *</label>
                  <input
                    required
                    maxLength={40}
                    value={sClassName}
                    onChange={(e) => setSClassName(e.target.value)}
                    placeholder="IX-A"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Nomor Peserta (Opsional)</label>
                  <input
                    maxLength={40}
                    value={sExamNumber}
                    onChange={(e) => setSExamNumber(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">Status Kelulusan *</label>
                  <select
                    value={sStatus}
                    onChange={(e) => setSStatus(e.target.value as KelulusanStatus)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-bold"
                  >
                    <option value="LULUS">LULUS</option>
                    <option value="TIDAK_LULUS">TIDAK LULUS</option>
                    <option value="DITUNDA">DITUNDA</option>
                  </select>
                </div>
                {sStatus === 'DITUNDA' && (
                  <div className="sm:col-span-2">
                    <label className="font-semibold text-amber-800">
                      Penjelasan Alasan Penundaan *
                    </label>
                    <textarea
                      required
                      rows={2}
                      maxLength={500}
                      value={sPendingReason}
                      onChange={(e) => setSPendingReason(e.target.value)}
                      placeholder="Jelaskan alasan kelulusan ditunda dan langkah yang harus dilakukan siswa..."
                      className="mt-1 w-full rounded-xl border border-amber-300 bg-amber-50/40 px-3 py-2"
                    />
                  </div>
                )}
                <div>
                  <label className="font-semibold text-slate-700">
                    Nilai Rata-Rata Ujian (0–100)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    value={sAverageScore}
                    onChange={(e) => setSAverageScore(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Predikat (Kosongkan = Otomatis)
                  </label>
                  <input
                    maxLength={60}
                    value={sPredicate}
                    onChange={(e) => setSPredicate(e.target.value)}
                    placeholder={
                      autoPredicatePreview ? `Otomatis: ${autoPredicatePreview}` : 'Sangat Baik / Baik'
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">Catatan Khusus Siswa (Opsional)</label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={sNote}
                    onChange={(e) => setSNote(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>
            </form>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3.5 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={closeStudentModal}
                disabled={savingStudent}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                form="kelulusan-student-form"
                disabled={savingStudent}
                className="inline-flex items-center gap-1.5 min-h-[38px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-5 py-2 rounded-xl"
              >
                {savingStudent && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Simpan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL KONFIRMASI AKSI DESTRUKTIF */}
      {confirmDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="kelulusan-confirm-modal-title"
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
                  id="kelulusan-confirm-modal-title"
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
